// 1.1.97 build-gate fix: the channel registration file is valid in exactly
// two states — completely empty (not yet registered; release build refuses)
// or correctly registered (exact https hosts + canonical 32-byte Ed25519
// public keys, update and announce keys distinct). A half-filled file is
// the defect and must fail in either era. Before this, tests asserted
// "empty" unconditionally, so filling the channel broke the gate (352/358)
// while the release build needed it filled.
export function channelState(target) {
  const t = target || {};
  const feedHosts = t.feedHosts, announceHosts = t.announceHosts;
  const publicKey = String(t.publicKey || ''), announcePublicKey = String(t.announcePublicKey || '');
  const empty = Array.isArray(feedHosts) && feedHosts.length === 0
    && Array.isArray(announceHosts) && announceHosts.length === 0
    && publicKey === '' && announcePublicKey === '';
  if (empty) return 'empty';
  const hostOk = h => typeof h === 'string'
    && /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(h);
  const keyOk = k => /^[A-Za-z0-9+/]{43}=$/.test(k)
    && Buffer.from(k, 'base64').length === 32
    && Buffer.from(k, 'base64').toString('base64') === k;
  const registered = Array.isArray(feedHosts) && feedHosts.length > 0 && feedHosts.every(hostOk)
    && Array.isArray(announceHosts) && announceHosts.length > 0 && announceHosts.every(hostOk)
    && keyOk(publicKey) && keyOk(announcePublicKey)
    && publicKey !== announcePublicKey;
  return registered ? 'registered' : 'invalid';
}
export function assertChannelState(assert, target, label) {
  const state = channelState(target);
  assert.ok(state === 'empty' || state === 'registered',
    (label || 'deploy-target') + ': channel must be empty OR correctly registered, got ' + state
    + ' — a half-filled deploy-target.json is refused');
  return state;
}
