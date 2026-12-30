import {ApiError, requireValue} from './errors.js';

export const groupIdPattern = /^[0-9]{5,30}(-[0-9]{5,20})?@g\.us$/;
const maxBytes = 32 * 1024;

export async function readJson(req) {
  requireValue(/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers['content-type'] || '')
    && !req.headers['content-encoding'], 'JSON_REQUIRED', 415);
  const chunks = [];
  let size = 0;
  for await (const chunk of req.iterator({destroyOnReturn: false})) {
    size += chunk.length;
    requireValue(size <= maxBytes, 'BODY_TOO_LARGE', 413);
    chunks.push(chunk);
  }
  try {
    return JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(Buffer.concat(chunks)));
  } catch {
    throw new ApiError('INVALID_JSON', 400);
  }
}

export function messageBody(body) {
  requireValue(body && typeof body === 'object' && !Array.isArray(body)
    && Object.keys(body).length === 2 && Object.hasOwn(body, 'message')
    && (Object.hasOwn(body, 'number') !== Object.hasOwn(body, 'groupId')), 'INVALID_FIELDS');

  const {message} = body;
  requireValue(typeof message === 'string' && message.isWellFormed() && message.trim()
    && [...message].length <= 4096, 'INVALID_MESSAGE');

  if (Object.hasOwn(body, 'number')) {
    requireValue(typeof body.number === 'string' && /^\+?[1-9][0-9]{7,14}$/.test(body.number), 'INVALID_NUMBER');
    return {number: body.number.replace(/^\+/, ''), message};
  }
  requireValue(typeof body.groupId === 'string' && groupIdPattern.test(body.groupId), 'INVALID_GROUP_ID');
  return {groupId: body.groupId, message};
}
