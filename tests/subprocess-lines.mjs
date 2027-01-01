// Subprocess text is not line-ending stable across platforms: Python's
// text stdout translates '\n' to CRLF on Windows, while Node's does not.
// A producer that already wrote explicit CRLF through a text stream gets
// '\r\r\n' on Windows (CI #236: the rikaz221 guard itself), so any run of
// carriage returns before a newline is one line ending, never blank lines.
// Every exact line assertion over child-process output goes through here,
// so a trailing '\r' can never masquerade as part of the measured value
// (CI #234: rikaz207 + rikaz212 failed on Windows only for this reason).
export const normalizeSubprocessText = (value) =>
  String(value ?? '').replace(/\r+\n/g, '\n').replace(/\r/g, '\n');

export const splitSubprocessLines = (value) =>
  normalizeSubprocessText(value).trim().split('\n');
