'use strict';
const express = require('express');
const { query, transaction } = require('./db');
const { requireAuth, requireNotTeacher } = require('./auth');
const { validateUuid } = require('./chat-service');
const router = express.Router();
router.use(requireAuth, requireNotTeacher);
const handle = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);
const fail = (code, status = 400) => Object.assign(new Error(code), { code, status });
const safeUrl = (value) => {
  if (value == null || value === '') return null;
  if (typeof value !== 'string' || value.length > 2048) throw fail('bad_request');
  let parsed; try { parsed = new URL(value); } catch { throw fail('bad_request'); }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) throw fail('bad_request');
  return parsed.toString();
};
const blocked = async (a,b) => {
  const { rows } = await query(`SELECT 1 FROM user_blocks WHERE (blocker_id=$1 AND blocked_id=$2) OR (blocker_id=$2 AND blocked_id=$1)`, [a,b]);
  return !!rows.length;
};
async function friendship(a,b,client=query) {
  const { rows } = await client(`SELECT request_id FROM social_friend_requests WHERE status='accepted' AND LEAST(requester_id,recipient_id)=LEAST($1::uuid,$2::uuid) AND GREATEST(requester_id,recipient_id)=GREATEST($1::uuid,$2::uuid) LIMIT 1`,[a,b]);
  return !!rows.length;
}
router.get('/me', handle(async (req,res) => {
  const { rows } = await query(`SELECT u.user_id AS id,u.name,u.username,u.grade,u.school,u.school_id AS "schoolId",u.bio,
    u.avatar_url AS "avatarUrl",u.cover_url AS "coverUrl",u.profile_visibility AS visibility,u.role,
    (SELECT count(*)::int FROM social_follows f WHERE f.followed_id=u.user_id AND f.status='accepted') AS followers,
    (SELECT count(*)::int FROM social_follows f WHERE f.follower_id=u.user_id AND f.status='accepted') AS following,
    (SELECT count(*)::int FROM social_friend_requests f WHERE f.status='accepted' AND (f.requester_id=u.user_id OR f.recipient_id=u.user_id)) AS friends
    FROM users u WHERE u.user_id=$1`,[req.user.user_id]);
  res.json({ profile: rows[0] });
}));
router.put('/me', handle(async (req,res) => {
  const body=req.body||{};
  if (typeof body.bio !== 'string' || body.bio.length>300 || !['public','private'].includes(body.visibility)) throw fail('bad_request');
  const hasAvatar = Object.prototype.hasOwnProperty.call(body, 'avatarUrl');
  const hasCover = Object.prototype.hasOwnProperty.call(body, 'coverUrl');
  const avatar = hasAvatar ? safeUrl(body.avatarUrl) : null;
  const cover = hasCover ? safeUrl(body.coverUrl) : null;
  const { rows }=await query(`UPDATE users
    SET bio=$2,
        avatar_url=CASE WHEN $3::boolean THEN $4 ELSE avatar_url END,
        cover_url=CASE WHEN $5::boolean THEN $6 ELSE cover_url END,
        profile_visibility=$7,updated_at=now()
    WHERE user_id=$1
    RETURNING user_id AS id,name,username,grade,school,school_id AS "schoolId",bio,avatar_url AS "avatarUrl",cover_url AS "coverUrl",profile_visibility AS visibility`,
    [req.user.user_id,body.bio.trim(),hasAvatar,avatar,hasCover,cover,body.visibility]);
  res.json({profile:rows[0]});
}));
router.get('/profiles/:id', handle(async(req,res)=>{
  const id=validateUuid(req.params.id); if(await blocked(req.user.user_id,id)) throw fail('blocked',403);
  const {rows}=await query(`SELECT u.user_id AS id,u.name,u.username,u.grade,u.school,u.bio,u.avatar_url AS "avatarUrl",u.cover_url AS "coverUrl",u.profile_visibility AS visibility,
    (SELECT count(*)::int FROM social_follows f WHERE f.followed_id=u.user_id AND f.status='accepted') AS followers,
    (SELECT count(*)::int FROM social_follows f WHERE f.follower_id=u.user_id AND f.status='accepted') AS following,
    (SELECT count(*)::int FROM social_friend_requests f WHERE f.status='accepted' AND (f.requester_id=u.user_id OR f.recipient_id=u.user_id)) AS "friendsCount",
    EXISTS(SELECT 1 FROM social_follows f WHERE f.follower_id=$1 AND f.followed_id=u.user_id AND f.status='accepted') AS "iFollow",
    (SELECT f.status FROM social_follows f WHERE f.follower_id=$1 AND f.followed_id=u.user_id) AS "followStatus",
    EXISTS(SELECT 1 FROM social_friend_requests f WHERE f.status='accepted' AND LEAST(f.requester_id,f.recipient_id)=LEAST($1::uuid,u.user_id) AND GREATEST(f.requester_id,f.recipient_id)=GREATEST($1::uuid,u.user_id)) AS friends,
    (SELECT f.status FROM social_friend_requests f WHERE f.status='pending' AND ((f.requester_id=$1 AND f.recipient_id=u.user_id) OR (f.requester_id=u.user_id AND f.recipient_id=$1)) ORDER BY f.created_at DESC LIMIT 1) AS "friendRequestStatus",
    (SELECT f.requester_id=$1 FROM social_friend_requests f WHERE f.status='pending' AND ((f.requester_id=$1 AND f.recipient_id=u.user_id) OR (f.requester_id=u.user_id AND f.recipient_id=$1)) ORDER BY f.created_at DESC LIMIT 1) AS "sentFriendRequest"
    FROM users u WHERE u.user_id=$2 AND u.account_status='active' AND u.role='student'`,[req.user.user_id,id]);
  const p=rows[0]; if(!p) throw fail('not_found',404);
  const owner=p.id===req.user.user_id; const approved=p.iFollow; const visible=p.visibility==='public'||owner||approved;
  if(!visible){p.bio='';p.avatarUrl=null;p.coverUrl=null;p.school=null;p.grade=null;}
  p.canViewRestricted=visible; p.isOwner=owner;
  res.json({profile:p});
}));
router.get('/profiles/:id/followers',handle(async(req,res)=>{const id=validateUuid(req.params.id);if(await blocked(req.user.user_id,id)) throw fail('blocked',403);const {rows:owner}=await query('SELECT profile_visibility FROM users WHERE user_id=$1',[id]);if(!owner[0]) throw fail('not_found',404);if(owner[0].profile_visibility==='private'&&id!==req.user.user_id){const {rows}=await query(`SELECT 1 FROM social_follows WHERE follower_id=$1 AND followed_id=$2 AND status='accepted'`,[req.user.user_id,id]);if(!rows[0]) throw fail('private_profile',403);}const {rows}=await query(`SELECT u.user_id AS id,u.name,u.username,u.avatar_url AS "avatarUrl" FROM social_follows f JOIN users u ON u.user_id=f.follower_id WHERE f.followed_id=$1 AND f.status='accepted' ORDER BY u.name LIMIT 100`,[id]);res.json({users:rows});}));
router.get('/profiles/:id/following',handle(async(req,res)=>{const id=validateUuid(req.params.id);if(await blocked(req.user.user_id,id)) throw fail('blocked',403);const {rows:owner}=await query('SELECT profile_visibility FROM users WHERE user_id=$1',[id]);if(!owner[0]) throw fail('not_found',404);if(owner[0].profile_visibility==='private'&&id!==req.user.user_id){const {rows}=await query(`SELECT 1 FROM social_follows WHERE follower_id=$1 AND followed_id=$2 AND status='accepted'`,[req.user.user_id,id]);if(!rows[0]) throw fail('private_profile',403);}const {rows}=await query(`SELECT u.user_id AS id,u.name,u.username,u.avatar_url AS "avatarUrl" FROM social_follows f JOIN users u ON u.user_id=f.followed_id WHERE f.follower_id=$1 AND f.status='accepted' ORDER BY u.name LIMIT 100`,[id]);res.json({users:rows});}));
router.post('/profiles/:id/follow',handle(async(req,res)=>{
  const target=validateUuid(req.params.id), actor=req.user.user_id; if(target===actor) throw fail('bad_request'); if(await blocked(actor,target)) throw fail('blocked',403);
  const result=await transaction(async c=>{
    const {rows}=await c.query(`SELECT profile_visibility FROM users WHERE user_id=$1 AND account_status='active' AND role='student' FOR UPDATE`,[target]);
    if(!rows[0]) throw fail('not_found',404);
    const status=rows[0].profile_visibility==='private'?'pending':'accepted';
    await c.query(`INSERT INTO social_follows(follower_id,followed_id,status) VALUES($1,$2,$3) ON CONFLICT(follower_id,followed_id) DO UPDATE SET status=EXCLUDED.status,updated_at=now()`,[actor,target,status]);
    return status;
  }); res.status(201).json({status:result});
}));
router.delete('/profiles/:id/follow',handle(async(req,res)=>{const id=validateUuid(req.params.id);await query('DELETE FROM social_follows WHERE follower_id=$1 AND followed_id=$2',[req.user.user_id,id]);res.json({ok:true});}));
router.delete('/profiles/:id/followers/:followerId',handle(async(req,res)=>{const owner=validateUuid(req.params.id),follower=validateUuid(req.params.followerId);if(owner!==req.user.user_id) throw fail('forbidden',403);const {rowCount}=await query(`DELETE FROM social_follows WHERE followed_id=$1 AND follower_id=$2`,[owner,follower]);if(!rowCount) throw fail('not_found',404);res.json({ok:true});}));
router.get('/follow-requests',handle(async(req,res)=>{const {rows}=await query(`SELECT f.follower_id AS id,u.name,u.username,u.avatar_url AS "avatarUrl",f.created_at AS "createdAt" FROM social_follows f JOIN users u ON u.user_id=f.follower_id WHERE f.followed_id=$1 AND f.status='pending' ORDER BY f.created_at DESC`,[req.user.user_id]);res.json({requests:rows});}));
router.post('/follow-requests/:id/:action',handle(async(req,res)=>{const id=validateUuid(req.params.id), action=req.params.action;if(!['approve','decline'].includes(action)) throw fail('bad_request');if(await blocked(req.user.user_id,id)) throw fail('blocked',403);let rowCount=0;if(action==='approve'){const result=await query(`UPDATE social_follows SET status='accepted',updated_at=now() WHERE follower_id=$1 AND followed_id=$2 AND status='pending'`,[id,req.user.user_id]);rowCount=result.rowCount;}else{const result=await query(`DELETE FROM social_follows WHERE follower_id=$1 AND followed_id=$2 AND status='pending'`,[id,req.user.user_id]);rowCount=result.rowCount;}if(!rowCount) throw fail('not_found',404);res.json({ok:true,status:action==='approve'?'accepted':'declined'});}));
router.post('/profiles/:id/friend-requests',handle(async(req,res)=>{const target=validateUuid(req.params.id),actor=req.user.user_id;if(target===actor||await blocked(actor,target)) throw fail('blocked',403);const {rows:targetRows}=await query(`SELECT 1 FROM users WHERE user_id=$1 AND role='student' AND account_status='active'`,[target]);if(!targetRows[0]) throw fail('not_found',404);const exists=await friendship(actor,target);if(exists) throw fail('already_friends',409);const {rows}=await query(`INSERT INTO social_friend_requests(requester_id,recipient_id,status) VALUES($1,$2,'pending') ON CONFLICT DO NOTHING RETURNING request_id AS id,status`,[actor,target]);if(!rows[0]) throw fail('request_exists',409);res.status(201).json({request:rows[0]});}));
router.get('/friend-requests',handle(async(req,res)=>{const {rows}=await query(`SELECT f.request_id AS id,f.requester_id AS "userId",u.name,u.username,u.avatar_url AS "avatarUrl",f.created_at AS "createdAt" FROM social_friend_requests f JOIN users u ON u.user_id=f.requester_id WHERE f.recipient_id=$1 AND f.status='pending' ORDER BY f.created_at DESC`,[req.user.user_id]);res.json({requests:rows});}));
router.post('/friend-requests/:id/:action',handle(async(req,res)=>{const id=Number(req.params.id),action=req.params.action;if(!Number.isSafeInteger(id)||id<1||!['accept','decline'].includes(action)) throw fail('bad_request');const {rows:pending}=await query(`SELECT requester_id FROM social_friend_requests WHERE request_id=$1 AND recipient_id=$2 AND status='pending'`,[id,req.user.user_id]);if(!pending[0]) throw fail('not_found',404);if(await blocked(req.user.user_id,pending[0].requester_id)) throw fail('blocked',403);const {rows}=await query(`UPDATE social_friend_requests SET status=$3,updated_at=now() WHERE request_id=$1 AND recipient_id=$2 AND status='pending' RETURNING request_id`,[id,req.user.user_id,action==='accept'?'accepted':'declined']);if(!rows[0]) throw fail('not_found',404);res.json({ok:true,status:action==='accept'?'friends':'declined'});}));
router.delete('/friend-requests/:id',handle(async(req,res)=>{const id=Number(req.params.id);if(!Number.isSafeInteger(id)||id<1) throw fail('bad_request');const {rows}=await query(`UPDATE social_friend_requests SET status='cancelled',updated_at=now() WHERE request_id=$1 AND requester_id=$2 AND status='pending' RETURNING request_id`,[id,req.user.user_id]);if(!rows[0]) throw fail('not_found',404);res.json({ok:true});}));
router.get('/friends',handle(async(req,res)=>{const {rows}=await query(`SELECT u.user_id AS id,u.name,u.username,u.avatar_url AS "avatarUrl" FROM social_friend_requests f JOIN users u ON u.user_id=CASE WHEN f.requester_id=$1 THEN f.recipient_id ELSE f.requester_id END WHERE f.status='accepted' AND (f.requester_id=$1 OR f.recipient_id=$1) ORDER BY u.name`,[req.user.user_id]);res.json({friends:rows});}));
router.delete('/friends/:id',handle(async(req,res)=>{const id=validateUuid(req.params.id);const {rows}=await query(`UPDATE social_friend_requests SET status='removed',updated_at=now() WHERE status='accepted' AND LEAST(requester_id,recipient_id)=LEAST($1::uuid,$2::uuid) AND GREATEST(requester_id,recipient_id)=GREATEST($1::uuid,$2::uuid) RETURNING request_id`,[req.user.user_id,id]);await query('DELETE FROM social_close_friends WHERE (owner_id=$1 AND friend_id=$2) OR (owner_id=$2 AND friend_id=$1)',[req.user.user_id,id]);if(!rows[0]) throw fail('not_found',404);res.json({ok:true});}));
router.get('/close-friends',handle(async(req,res)=>{const {rows}=await query(`SELECT u.user_id AS id,u.name,u.username FROM social_close_friends c JOIN users u ON u.user_id=c.friend_id WHERE c.owner_id=$1 ORDER BY u.name`,[req.user.user_id]);res.json({friends:rows});}));
router.post('/close-friends/:id',handle(async(req,res)=>{const id=validateUuid(req.params.id);if(id===req.user.user_id||!(await friendship(req.user.user_id,id))) throw fail('friends_only',403);await query('INSERT INTO social_close_friends(owner_id,friend_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[req.user.user_id,id]);res.status(201).json({ok:true});}));
router.delete('/close-friends/:id',handle(async(req,res)=>{const id=validateUuid(req.params.id);await query('DELETE FROM social_close_friends WHERE (owner_id=$1 AND friend_id=$2) OR (owner_id=$2 AND friend_id=$1)',[req.user.user_id,id]);res.json({ok:true});}));
module.exports=router;
