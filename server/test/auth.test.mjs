import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  AuthError,
  COOKIES,
  clearCookieHeader,
  cookieHeader,
  finishLogin,
  loadAuthConfig,
  readSession,
  safeNext,
  sessionCookie,
  startLogin,
  verifyClaims,
} from '../src/auth.mjs';

const env = {
  OPEN_SLIDE_BASE: '/slidoo/',
  GOOGLE_CLIENT_ID: 'client-123.apps.googleusercontent.com',
  GOOGLE_CLIENT_SECRET: 'secret-abc',
  SLIDOO_SESSION_SECRET: 'signing-key',
};
const auth = loadAuthConfig(env);
const redirectUri = 'https://dts-lab.web.id/slidoo/api/auth/callback';

function makeIdToken(claims) {
  return `header.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.signature`;
}

function validClaims(overrides = {}) {
  return {
    iss: 'https://accounts.google.com',
    aud: auth.clientId,
    exp: Math.floor(Date.now() / 1000) + 600,
    nonce: 'nonce-value',
    email: 'budi@ugm.ac.id',
    email_verified: true,
    name: 'Budi',
    sub: 'google-sub-1',
    ...overrides,
  };
}

test('login stays off until every credential is present', () => {
  assert.equal(loadAuthConfig({}).enabled, false);
  assert.equal(loadAuthConfig({ GOOGLE_CLIENT_ID: 'x' }).enabled, false);
  // A client id and secret without a signing key must not enable sessions.
  assert.equal(
    loadAuthConfig({ GOOGLE_CLIENT_ID: 'x', GOOGLE_CLIENT_SECRET: 'y' }).enabled,
    false,
  );
  assert.equal(auth.enabled, true);
  assert.deepEqual(auth.allowedDomains, ['ugm.ac.id', 'mail.ugm.ac.id']);
});

test('only UGM mailboxes are accepted', () => {
  const ok = verifyClaims(validClaims(), { auth, nonce: 'nonce-value', redirectUri });
  assert.equal(ok.email, 'budi@ugm.ac.id');

  assert.equal(
    verifyClaims(validClaims({ email: 'dosen@mail.ugm.ac.id' }), { auth, nonce: 'nonce-value', redirectUri }).email,
    'dosen@mail.ugm.ac.id',
  );

  for (const email of ['orang@gmail.com', 'budi@ugm.ac.id.evil.com', 'budi@notugm.ac.id']) {
    assert.throws(
      () => verifyClaims(validClaims({ email }), { auth, nonce: 'nonce-value', redirectUri }),
      (error) => error instanceof AuthError && error.code === 'not_ugm',
      `${email} seharusnya ditolak`,
    );
  }
});

test('claim checks reject the wrong issuer, audience, nonce and expiry', () => {
  const cases = [
    ['bad_issuer', { iss: 'https://evil.example' }],
    ['bad_audience', { aud: 'other-client' }],
    ['expired', { exp: Math.floor(Date.now() / 1000) - 10 }],
    ['unverified', { email_verified: false }],
  ];
  for (const [code, overrides] of cases) {
    assert.throws(
      () => verifyClaims(validClaims(overrides), { auth, nonce: 'nonce-value', redirectUri }),
      (error) => error.code === code,
      `harus gagal dengan ${code}`,
    );
  }
  assert.throws(
    () => verifyClaims(validClaims(), { auth, nonce: 'different', redirectUri }),
    (error) => error.code === 'bad_nonce',
  );
});

test('redirect targets never leave the Slidoo base path', () => {
  assert.equal(safeNext(auth, '/slidoo/upload'), '/slidoo/upload');
  assert.equal(safeNext(auth, '/slidoo/'), '/slidoo/');
  for (const bad of ['https://evil.example/x', '//evil.example', '/elsewhere', '/slidoo/../..', '']) {
    assert.equal(safeNext(auth, bad), '/slidoo/', `${bad} seharusnya jatuh ke default`);
  }
});

test('session cookie round-trips and rejects tampering', () => {
  const user = { email: 'budi@ugm.ac.id', name: 'Budi', sub: 'google-sub-1' };
  const value = sessionCookie(auth, user);
  assert.deepEqual(readSession(auth, { [COOKIES.session]: value }).email, 'budi@ugm.ac.id');

  // Any edit to the payload must invalidate the signature.
  const [body, mac] = value.split('.');
  const forged = Buffer.from(JSON.stringify({ user: { email: 'evil@ugm.ac.id' }, exp: Date.now() + 1000 }))
    .toString('base64url');
  assert.equal(readSession(auth, { [COOKIES.session]: `${forged}.${mac}` }), null);
  assert.equal(readSession(auth, { [COOKIES.session]: `${body}.deadbeef` }), null);
  assert.equal(readSession(auth, {}), null);
  // A cookie signed with a different key is not trusted.
  const other = loadAuthConfig({ ...env, SLIDOO_SESSION_SECRET: 'another-key' });
  assert.equal(readSession(other, { [COOKIES.session]: value }), null);
});

test('cookie headers are httpOnly, scoped to the base path and secure when asked', () => {
  const header = cookieHeader(COOKIES.session, 'abc', { auth, maxAge: 60, secure: true });
  assert.match(header, /HttpOnly/);
  assert.match(header, /SameSite=Lax/);
  assert.match(header, /Path=\/slidoo/);
  assert.match(header, /Secure/);
  assert.doesNotMatch(cookieHeader(COOKIES.state, 'abc', { auth, maxAge: 60, secure: false }), /Secure/);
  assert.match(clearCookieHeader(COOKIES.state, { auth }), /Max-Age=0/);
});

test('start moves state, nonce and PKCE into a signed cookie, not the URL', () => {
  const { url, cookie } = startLogin(auth, { next: '/slidoo/upload', redirectUri });
  const parsed = new URL(url);
  assert.equal(parsed.origin, 'https://accounts.google.com');
  assert.equal(parsed.searchParams.get('client_id'), auth.clientId);
  assert.equal(parsed.searchParams.get('redirect_uri'), redirectUri);
  assert.equal(parsed.searchParams.get('code_challenge_method'), 'S256');
  assert.ok(parsed.searchParams.get('code_challenge'));
  assert.ok(parsed.searchParams.get('nonce'));
  // The verifier must never travel to Google.
  assert.equal(parsed.searchParams.get('code_verifier'), null);
  assert.doesNotMatch(url, new RegExp(cookie.split('.')[0]));

  // Wrong state is refused before any token exchange happens.
  return assert.rejects(
    finishLogin(auth, {
      code: 'code-1',
      state: 'not-the-saved-state',
      cookie,
      redirectUri,
      fetchImpl: () => assert.fail('tidak boleh menukar kode'),
    }),
    (error) => error.code === 'bad_state',
  );
});

test('callback exchanges the code and accepts a UGM token, sending the verifier', async () => {
  const { cookie } = startLogin(auth, { next: '/slidoo/upload', redirectUri });
  // Read the saved state the same way the server would.
  const state = JSON.parse(
    Buffer.from(cookie.split('.')[0], 'base64url').toString('utf8'),
  ).state;
  let sent;
  const fetchImpl = async (url, options) => {
    sent = new URLSearchParams(options.body);
    return {
      ok: true,
      json: async () => ({
        id_token: makeIdToken(validClaims({ nonce: JSON.parse(Buffer.from(cookie.split('.')[0], 'base64url').toString('utf8')).nonce })),
      }),
    };
  };
  const result = await finishLogin(auth, { code: 'code-1', state, cookie, redirectUri, fetchImpl });
  assert.equal(result.user.email, 'budi@ugm.ac.id');
  assert.equal(result.next, '/slidoo/upload');
  assert.equal(sent.get('code'), 'code-1');
  assert.equal(sent.get('code_verifier'), JSON.parse(Buffer.from(cookie.split('.')[0], 'base64url').toString('utf8')).verifier);
  assert.equal(sent.get('client_secret'), env.GOOGLE_CLIENT_SECRET);
});

test('a rejected token exchange surfaces as a safe error', async () => {
  const { cookie } = startLogin(auth, { next: '/slidoo/', redirectUri });
  const state = JSON.parse(Buffer.from(cookie.split('.')[0], 'base64url').toString('utf8')).state;
  await assert.rejects(
    finishLogin(auth, {
      code: 'code-1',
      state,
      cookie,
      redirectUri,
      fetchImpl: async () => ({ ok: false, status: 400, json: async () => ({}) }),
    }),
    (error) => error.code === 'token_exchange' && error.status === 502,
  );
});
