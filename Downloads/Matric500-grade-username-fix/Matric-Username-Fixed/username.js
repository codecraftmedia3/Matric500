'use strict';

const crypto = require('crypto');
const { RESERVED_USERNAMES } = require('./username-service');

function cleanPart(value) {
  return String(value || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function usernameBase(name, email) {
  const localPart = String(email || '').split('@')[0];
  const preferred = cleanPart(name) || cleanPart(localPart) || 'student';
  const fallback = cleanPart(localPart) || 'student';
  const value = preferred.length >= 3 ? preferred : fallback;
  return (value.length >= 3 ? value : 'student').slice(0, 30);
}

/** Reserves a username inside the caller's transaction. The DB unique index remains authoritative. */
async function reserveUsername(client, name, email, externalId) {
  const base = usernameBase(name, email);
  const digest = crypto.createHash('sha256').update(String(externalId || email || name || 'student')).digest('hex');
  const candidates = [
    base,
    `${base.slice(0, 9)}_${digest.slice(0, 20)}`,
    `${base.slice(0, 5)}_${digest.slice(0, 24)}`,
  ].filter((candidate) => !RESERVED_USERNAMES.has(candidate));

  for (const candidate of candidates) {
    const { rows } = await client.query(
      'SELECT 1 FROM users WHERE lower(username)=lower($1) LIMIT 1',
      [candidate]
    );
    if (!rows.length) return candidate;
  }
  throw Object.assign(new Error('Could not allocate a unique username'), { code: 'USERNAME_ALLOCATION_FAILED' });
}

module.exports = { cleanPart, usernameBase, reserveUsername };
