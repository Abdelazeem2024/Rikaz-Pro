// Channel registration states. Owner 2027-01-02: Rikaz is UPDATES ONLY
// («لا اريد نسخه للاعلانات فقط التحديثات»), superseding the both-channels
// rule. Exactly two valid states:
//   'empty'      — not yet registered (release build refuses, prechannel ok)
//   'registered' — feedHosts + update publicKey correctly registered, and
//                  announcement fields ABSENT/empty
// Named invalid states, never silently accepted:
//   'invalid-announcements-present' — any announceHosts/announcePublicKey
//   'invalid'                       — half-filled/malformed update channel
export function channelState(target) {
  const t = target || {};
  const feedHosts = t.feedHosts;
  const publicKey = String(t.publicKey || '');
  const announcePresent = (Array.isArray(t.announceHosts) && t.announceHosts.length > 0)
    || String(t.announcePublicKey || '').trim() !== '';
  if (announcePresent) return 'invalid-announcements-present';
  const empty = Array.isArray(feedHosts) && feedHosts.length === 0 && publicKey === '';
  if (empty) return 'empty';
  const hostOk = h => typeof h === 'string'
    && /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(h);
  const keyOk = k => /^[A-Za-z0-9+/]{43}=$/.test(k)
    && Buffer.from(k, 'base64').length === 32
    && Buffer.from(k, 'base64').toString('base64') === k;
  const registered = Array.isArray(feedHosts) && feedHosts.length > 0 && feedHosts.every(hostOk)
    && keyOk(publicKey);
  return registered ? 'registered' : 'invalid';
}
export function assertChannelState(assert, target, label) {
  const state = channelState(target);
  assert.ok(state === 'empty' || state === 'registered',
    (label || 'deploy-target') + ': updates-only channel must be empty OR correctly registered '
    + '(feedHosts+publicKey, no announcement fields), got ' + state);
  return state;
}
