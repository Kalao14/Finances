/* Tirelire · échanges avec le serveur et chiffrement de bout en bout (page uniquement). */
(function (root) {
  'use strict';
  const T = root.TL;
  const te = new TextEncoder(), td = new TextDecoder();
  const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

  const b64u = {
    enc(buf) {
      const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
      let s = '';
      for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
      return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    },
    dec(str) {
      const s = str.replace(/-/g, '+').replace(/_/g, '/');
      const bin = atob(s + '==='.slice((s.length + 3) % 4));
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    }
  };
  const hex = buf => Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, '0')).join('');
  const rand = n => crypto.getRandomValues(new Uint8Array(n));

  /* Clé de coffre : 160 bits aléatoires, 32 caractères base32 en groupes de 4. */
  function newKey() {
    let bits = 0, val = 0, out = '';
    for (const x of rand(20)) {
      val = (val << 8) | x; bits += 8;
      while (bits >= 5) { out += B32[(val >>> (bits - 5)) & 31]; bits -= 5; }
    }
    return out.match(/.{4}/g).join('-');
  }
  /* Saisie tolérante : 0 → O, 1 → I, 8 → B (ces chiffres n'existent pas dans l'alphabet de la clé). */
  const norm = k => String(k || '').toUpperCase().replace(/0/g, 'O').replace(/1/g, 'I').replace(/8/g, 'B').replace(/[^A-Z2-7]/g, '');

  function keyBytes(k) {
    const s = norm(k);
    if (s.length !== 32) return null;
    let bits = 0, val = 0;
    const out = [];
    for (const ch of s) {
      val = ((val << 5) | B32.indexOf(ch)) & 0xffff; bits += 5;
      if (bits >= 8) { out.push((val >>> (bits - 8)) & 255); bits -= 8; }
    }
    return new Uint8Array(out);
  }
  const cleanKey = k => (keyBytes(k) ? norm(k).match(/.{4}/g).join('-') : null);

  /* Dérivation HKDF : identifiant du coffre, preuve d'accès et clé AES-GCM, tous issus de la même clé. */
  async function derive(k) {
    const raw = keyBytes(k);
    if (!raw) throw new Error('Clé de coffre invalide : 32 caractères (lettres A à Z, chiffres 2 à 7).');
    const base = await crypto.subtle.importKey('raw', raw, 'HKDF', false, ['deriveBits', 'deriveKey']);
    const salt = te.encode('tirelire-coffre-v1');
    const bits = async info => crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info: te.encode(info) }, base, 256);
    const id = hex(await bits('id')), auth = b64u.enc(await bits('auth'));
    const key = await crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt, info: te.encode('enc') }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    return { id, auth, key };
  }
  async function seal(d, obj) {
    const iv = rand(12);
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: te.encode(d.id) }, d.key, te.encode(JSON.stringify(obj)));
    return { iv: b64u.enc(iv), data: b64u.enc(ct) };
  }
  async function open(d, r) {
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64u.dec(r.iv), additionalData: te.encode(d.id) }, d.key, b64u.dec(r.data));
    return JSON.parse(td.decode(pt));
  }
  const digest = async s => hex(await crypto.subtle.digest('SHA-256', te.encode(s)));

  /* Appel au serveur (corps text/plain : pas de requête préalable CORS, utile sur réseau lent). */
  async function call(body, ms = 15000) {
    const c = new AbortController();
    const t = setTimeout(() => c.abort(), ms);
    try {
      const r = await fetch(T.API, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=UTF-8' }, body: JSON.stringify(body), signal: c.signal, cache: 'no-store' });
      let j = {};
      try { j = await r.json(); } catch { /* réponse vide */ }
      return Object.assign({ status: r.status }, j);
    } catch {
      return { status: 0, error: 'hors connexion' };
    } finally { clearTimeout(t); }
  }

  root.TLC = { newKey, cleanKey, derive, seal, open, digest, call, b64u, hex, rand };
})(self);
