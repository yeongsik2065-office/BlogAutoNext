const crypto = require('node:crypto');
function normalizeTistoryBlogId(value) {
  const raw = String(value || '').trim().toLowerCase();
  if (!raw) return '';
  const id = raw.replace(/^https?:\/\//, '').replace(/\.tistory\.com\/?$/, '');
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(id)) throw new Error('티스토리 Blog ID 또는 https://블로그ID.tistory.com 형식으로 입력하세요.');
  return id;
}
function tistoryAccount(blogId) {
  const id = normalizeTistoryBlogId(blogId);
  if (!id) throw new Error('티스토리 Blog ID가 필요합니다.');
  return {id:`tistory-${crypto.createHash('sha256').update(id).digest('hex').slice(0,24)}`, blogId:id, label:`티스토리 ${id}`, platform:'tistory'};
}
module.exports = {normalizeTistoryBlogId, tistoryAccount};
