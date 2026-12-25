# Rikaz voice bridge — tiny-voca-neural Egyptian female voice (arzcs_female).
# Runs with the downloaded embeddable Python inside the voice pack dir.
# Modes: setup (extract wheels + espeak source, compile Cairene dictionary)
#        speak (text file -> WAV file, fully offline)
# Model/frontend: oddadmix/tiny-voca-neural-egyptian-code-switching
# (Apache-2.0). Phonemizer: espeak-ng fork, Cairene voice arz (GPL-3.0,
# source tarball is part of the downloaded pack; binary ships beside the app).
import ctypes
import importlib.util
import json
import os
import re
import shutil
import struct
import subprocess
import sys
import tarfile
import wave
import zipfile

PACK = os.path.dirname(os.path.abspath(__file__))
# OrtApi function-pointer indices for ONNX Runtime 1.20.1, extracted from the
# official onnxruntime_c_api.h struct OrtApi field order (verified locally:
# full synthesis through these offsets produced the expected audio).
ORT_OFF = {
    "GetErrorMessage": 2, "CreateEnv": 3, "CreateSession": 7, "Run": 9,
    "CreateSessionOptions": 10, "SetIntraOpNumThreads": 24,
    "CreateTensorWithDataAsOrtValue": 49, "GetTensorMutableData": 51,
    "GetTensorShapeElementCount": 64, "GetTensorTypeAndShape": 65,
    "CreateCpuMemoryInfo": 69, "ReleaseEnv": 92, "ReleaseStatus": 93,
    "ReleaseMemoryInfo": 94, "ReleaseSession": 95, "ReleaseValue": 96,
    "ReleaseTensorTypeAndShapeInfo": 99, "ReleaseSessionOptions": 100,
}
FEMALE_VOICE_ID = 1  # speakers: [arzcs_male, arzcs_female]
SAMPLE_RATE = 24000


def _extract_zip(src, dst):
    os.makedirs(dst, exist_ok=True)
    with zipfile.ZipFile(src) as z:
        for name in z.namelist():
            target = os.path.normpath(os.path.join(dst, name))
            if not target.startswith(os.path.normpath(dst) + os.sep):
                raise RuntimeError("unsafe path in archive: " + name)
        z.extractall(dst)


def setup(espeak_exe):
    site = os.path.join(PACK, "site")
    for wheel in ("onnxruntime.whl", "numpy.whl"):
        _extract_zip(os.path.join(PACK, "runtime", wheel), site)
    build = os.path.join(PACK, "espeak-build")
    data = os.path.join(build, "espeak-ng-data")
    os.makedirs(os.path.join(data, "lang", "sem"), exist_ok=True)
    os.makedirs(os.path.join(build, "src"), exist_ok=True)
    tar_path = os.path.join(PACK, "espeak-ng-arz.tar.gz")
    with tarfile.open(tar_path) as tar:
        members = []
        for m in tar.getmembers():
            n = m.name
            if (n.startswith(("dictsource/arz", "phsource/", "tools-arz/"))
                    or n in ("espeak-ng-data/lang/sem/arz", "COPYING")):
                if ".." in n.split("/"):
                    raise RuntimeError("unsafe path in espeak source: " + n)
                members.append(m)
        tar.extractall(build, members=members)
    env = dict(os.environ, ESPEAK_DATA_PATH=build)

    def run(args, cwd=None):
        proc = subprocess.run([espeak_exe] + args, cwd=cwd, env=env,
                              capture_output=True, text=True, timeout=600)
        if proc.returncode != 0:
            raise RuntimeError("espeak %s failed: %s" % (args, proc.stderr[-400:]))

    run(["--compile-phonemes"])
    run(["--compile-intonations"])
    run(["--compile=arz"], cwd=os.path.join(build, "dictsource"))
    dict_path = os.path.join(data, "arz_dict")
    if not os.path.isfile(dict_path) or os.path.getsize(dict_path) < 1000000:
        raise RuntimeError("Cairene dictionary was not compiled")
    # lexicon tree beside the build dir, where arz_frontend looks for it
    print(json.dumps({"ok": True, "arzDictBytes": os.path.getsize(dict_path)}))


def _sentences(text):
    # Same splitting contract as tiny_voca.infer.sentences/finished.
    text = re.sub(r"[\s\ufeff]+", " ", text).strip()
    if text and text.rstrip("\"')]\u00bb")[-1:] not in ".!?\u2026,;:":
        text += "."
    parts, current = [], ""
    for piece in re.split(r"(?:(?<=[.!?\u061f\u2026])|(?<=[.!?\u061f\u2026][\"')\]\u00bb]))\s+(?=\S)", text):
        current = (current + " " + piece) if current else piece
        if not re.search(r"(?:\b(?:mr|mrs|ms|dr|prof|sr|jr|st|vs|etc|no|inc|ltd|co|e\.g|i\.e|a\.m|p\.m)|\b[A-Z])\.$",
                         current, re.IGNORECASE | re.ASCII) \
                and not re.search(r"(?:^|[\s(])(?:[\u0621-\u064a]\.)+$", current):
            parts.append(current)
            current = ""
    if current:
        parts.append(current)
    return [p for p in parts if any(c.isalnum() for c in p)]


class Ort:
    def __init__(self, dll_path, model_path):
        if hasattr(os, "add_dll_directory"):
            os.add_dll_directory(os.path.dirname(dll_path))
        self.lib = ctypes.CDLL(dll_path)
        self.lib.OrtGetApiBase.restype = ctypes.c_void_p
        base = self.lib.OrtGetApiBase()
        get_api = ctypes.CFUNCTYPE(ctypes.c_void_p, ctypes.c_uint32)(
            ctypes.cast(base, ctypes.POINTER(ctypes.c_void_p))[0])
        self.api = get_api(20)
        if not self.api:
            raise RuntimeError("ONNX Runtime API 20 unavailable")
        vp = ctypes.c_void_p
        self._get_msg = self._fn("GetErrorMessage", ctypes.c_char_p, vp)
        self._release_status = self._fn("ReleaseStatus", None, vp)
        self.env = vp()
        self._check(self._fn("CreateEnv", vp, ctypes.c_int, ctypes.c_char_p,
                             ctypes.POINTER(vp))(3, b"rikaz-voice", ctypes.byref(self.env)))
        self.opts = vp()
        self._check(self._fn("CreateSessionOptions", vp, ctypes.POINTER(vp))(
            ctypes.byref(self.opts)))
        threads = max(1, min(4, os.cpu_count() or 2))
        self._check(self._fn("SetIntraOpNumThreads", vp, vp, ctypes.c_int)(
            self.opts, threads))
        self.sess = vp()
        model_arg = model_path if os.name != "nt" else None
        if os.name == "nt":
            # CreateSession takes ORTCHAR_T* (UTF-16 on Windows)
            create = self._fn("CreateSession", vp, vp, ctypes.c_wchar_p, vp,
                              ctypes.POINTER(vp))
            self._check(create(self.env, model_path, self.opts, ctypes.byref(self.sess)))
        else:
            create = self._fn("CreateSession", vp, vp, ctypes.c_char_p, vp,
                              ctypes.POINTER(vp))
            self._check(create(self.env, model_arg.encode(), self.opts,
                               ctypes.byref(self.sess)))
        self.mem = vp()
        self._check(self._fn("CreateCpuMemoryInfo", vp, ctypes.c_int, ctypes.c_int,
                             ctypes.POINTER(vp))(1, 0, ctypes.byref(self.mem)))

    def _fn(self, name, restype, *argtypes):
        ptr = ctypes.cast(self.api + ORT_OFF[name] * 8,
                          ctypes.POINTER(ctypes.c_void_p))[0]
        return ctypes.CFUNCTYPE(restype, *argtypes)(ptr)

    def _check(self, status):
        if status:
            msg = self._get_msg(status)
            text = msg.decode("utf-8", "replace") if msg else "ONNX Runtime error"
            self._release_status(status)
            raise RuntimeError(text)

    def run(self, ids, stress):
        vp = ctypes.c_void_p

        def tensor(data, shape, etype):
            buf = (ctypes.c_int64 * len(data))(*data) if etype == 7 \
                else (ctypes.c_float * len(data))(*data)
            shp = (ctypes.c_int64 * len(shape))(*shape)
            val = vp()
            self._check(self._fn(
                "CreateTensorWithDataAsOrtValue", vp, vp, vp, ctypes.c_size_t,
                ctypes.POINTER(ctypes.c_int64), ctypes.c_size_t, ctypes.c_int,
                ctypes.POINTER(vp))(
                self.mem, buf, ctypes.sizeof(buf), shp, len(shape), etype,
                ctypes.byref(val)))
            return val, buf, shp

        tensors = [tensor(list(ids), [1, len(ids)], 7),
                   tensor(list(stress), [1, len(stress)], 7),
                   tensor([FEMALE_VOICE_ID], [1], 7),
                   tensor([1.0], [1], 1)]
        inputs = (vp * 4)(*[t[0] for t in tensors])
        in_names = (ctypes.c_char_p * 4)(b"tokens", b"stress", b"voice", b"speed")
        out_names = (ctypes.c_char_p * 2)(b"audio", b"durations")
        outputs = (vp * 2)()
        self._check(self._fn(
            "Run", vp, vp, vp, ctypes.POINTER(ctypes.c_char_p),
            ctypes.POINTER(vp), ctypes.c_size_t,
            ctypes.POINTER(ctypes.c_char_p), ctypes.c_size_t,
            ctypes.POINTER(vp))(
            self.sess, None, in_names, inputs, 4, out_names, 2, outputs))
        info = vp()
        self._check(self._fn("GetTensorTypeAndShape", vp, vp, ctypes.POINTER(vp))(
            outputs[0], ctypes.byref(info)))
        count = ctypes.c_size_t()
        self._check(self._fn("GetTensorShapeElementCount", vp, vp,
                             ctypes.POINTER(ctypes.c_size_t))(
            info, ctypes.byref(count)))
        data = vp()
        self._check(self._fn("GetTensorMutableData", vp, vp, ctypes.POINTER(vp))(
            outputs[0], ctypes.byref(data)))
        audio = list((ctypes.c_float * count.value).from_address(data.value))
        for name, ptr in (("ReleaseTensorTypeAndShapeInfo", info),
                          ("ReleaseValue", outputs[0]), ("ReleaseValue", outputs[1])):
            if ptr:
                self._fn(name, None, vp)(ptr)
        for val, _buf, _shp in tensors:
            self._fn("ReleaseValue", None, vp)(val)
        return audio


def speak(text_path, wav_path, espeak_exe):
    build = os.path.join(PACK, "espeak-build")
    os.environ["ARZ_ESPEAK_ROOT"] = build
    os.environ["DIZIONE_DATA"] = os.path.join(PACK, "phonemizer")
    os.environ["ESPEAK_DATA_PATH"] = build
    sys.path.insert(0, os.path.join(PACK, "code"))
    sys.path.insert(0, os.path.join(PACK, "site"))
    # The downloaded phonemize.py resolves <root>/src/espeak-ng; on Windows
    # the binary is espeak-ng.exe beside the app. Point it at the real exe.
    import arz_frontend.phonemize as phonemize_mod
    import arz_frontend.pipeline as pipeline_mod
    phonemize_mod.resolve_espeak = lambda root=None: (build, espeak_exe)
    phonemize_mod.verify_arz_voice = lambda root=None: None
    pipeline_mod.resolve_espeak = phonemize_mod.resolve_espeak
    pipeline_mod.verify_arz_voice = phonemize_mod.verify_arz_voice
    spec = importlib.util.spec_from_file_location(
        "rikaz_tv_text", os.path.join(PACK, "code", "tiny_voca", "text.py"))
    tv_text = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(tv_text)
    with open(text_path, encoding="utf-8") as f:
        text = f.read()
    dll = os.path.join(PACK, "site", "onnxruntime", "capi",
                       "onnxruntime.dll" if os.name == "nt" else "libonnxruntime.so.1.20.1")
    ort = Ort(dll, os.path.join(PACK, "tiny-voca-neural-egyptian-fp32.onnx"))
    audio = []
    addressee = tv_text.passage_addressee(text)
    for part in _sentences(text):
        phones = tv_text.phonemize(
            part,
            addressee=addressee if tv_text.sentence_addressee(part) is None else None)
        if len(phones) > 500:
            raise RuntimeError("sentence too long to speak")
        audio.extend(ort.run(phones.ids, phones.stress))
    if not audio:
        raise RuntimeError("nothing to pronounce")
    peak = max(abs(x) for x in audio)
    scale = 0.99 / peak if peak > 0.99 else 1.0
    with wave.open(wav_path, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SAMPLE_RATE)
        w.writeframes(b"".join(
            struct.pack("<h", int(max(-1.0, min(1.0, x * scale)) * 32767))
            for x in audio))
    print(json.dumps({"ok": True, "seconds": round(len(audio) / SAMPLE_RATE, 2)}))


if __name__ == "__main__":
    mode = sys.argv[1]
    if mode == "setup":
        setup(sys.argv[2])
    elif mode == "speak":
        speak(sys.argv[2], sys.argv[3], sys.argv[4])
    else:
        raise SystemExit("unknown mode " + mode)
