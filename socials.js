'use strict';

(() => {
  const $ = (id) => document.getElementById(id);
  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[char]));
  const headers = { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch' };
  const state = {
    user: null, posts: [], conversations: [], active: null, socket: null,
    cursor: null, commentsOpen: new Set(), sharePost: null, toastTimer: null,
    searchResult: null, schools: [], discoverPage: 1, chatFilter: 'all', profile: null, viewedProfileId: null,
  };
  const friendly = {
    group_limit: 'You can own up to five groups at a time.',
    blocked_word: 'That message contains a word that is not allowed.',
    muted: 'Your account is temporarily muted from chat.',
    rate_limited: 'You are sending messages too quickly. Please wait a moment.',
    repeat_spam: 'That looks like a repeated message. Please change it and try again.',
    dm_not_allowed: 'This person only accepts messages from league or group mates.',
    blocked: 'A block between these accounts prevents this message.',
    invite_required: 'This is a private group. Use its invitation code to join.',
    rejoin_blocked: 'You cannot rejoin this group for seven days after being removed.',
    forbidden: 'You do not have permission to do that.',
    not_found: 'This content is no longer available.',
    duplicate_report: 'You already reported this item.',
    client_id_conflict: 'This message could not be safely retried. Please send it again.',
    auth_required: 'Your session expired. Please sign in again.',
    bad_request: 'Please check the information and try again.',
  };
  const api = async (path, options = {}) => {
    const response = await fetch(path, {
      credentials: 'same-origin',
      ...options,
      headers: { ...headers, ...(options.headers || {}) },
    });
    const data = await response.json().catch(() => ({}));
    if (response.status === 401) {
      location.replace('/login.html');
      throw new Error('auth_required');
    }
    if (!response.ok) throw new Error(data.error || 'request_failed');
    return data;
  };
  const messageFor = (error) => friendly[error && error.message] || 'Something went wrong. Please try again.';
  function toast(message) {
    const el = $('toast');
    el.textContent = message;
    el.classList.add('visible');
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => el.classList.remove('visible'), 3200);
  }
  const initials = (label) => String(label || '?').trim().slice(0, 1).toUpperCase();
  const displayName = (conversation) => conversation.kind === 'dm'
    ? conversation.peerName || `@${conversation.peerUsername || 'student'}`
    : conversation.name || (conversation.kind === 'league' ? 'My league' : 'Group');
  const viewLabel = (view) => ({ dm: 'Direct message', group: 'Study group', league: 'School league' }[view] || 'Conversation');
  const dateText = (date) => {
    const value = new Date(date);
    return Number.isNaN(value.getTime()) ? '' : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(value);
  };

  function setSection(section, options = {}) {
    const allowed = ['feed', 'chats', 'discover', 'leagues', 'profile', 'settings'];
    if (!allowed.includes(section)) section = 'feed';
    if (state.user && state.user.role === 'teacher' && !['feed', 'leagues'].includes(section)) section = 'feed';
    document.querySelectorAll('.social-section').forEach((view) => view.classList.toggle('hidden', view.id !== `${section}Section`));
    document.querySelectorAll('[data-section]').forEach((button) => {
      if (button.dataset.section === section) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    });
    if (section !== 'chats') document.querySelector('.chat-workspace')?.classList.remove('mobile-chat-open');
    if (!options.keepHash) history.replaceState(null, '', `${location.pathname}#/${section}`);
    if (section === 'feed' && !state.posts.length) loadFeed();
    if (section === 'chats') loadConversations();
    if (section === 'discover') loadDiscover();
    if (section === 'leagues') loadLeagues();
    if (section === 'profile') loadProfile();
    if (section === 'settings') loadSettings();
  }

  function postMarkup(post) {
    const flags = `${post.pinned ? '<span class="pill">Pinned</span>' : ''}${post.announcement ? '<span class="pill announcement">Announcement</span>' : ''}`;
    const image = post.hasImage ? `<img class="post-image" src="/api/news/${encodeURIComponent(post.id)}/image" alt="" loading="lazy">` : '';
    const reactions = ['like', 'love', 'helpful', 'insightful', 'fire'];
    const labels = { like: 'Like', love: 'Love', helpful: 'Helpful', insightful: 'Insightful', fire: '🔥 Fire' };
    const reactionButtons = reactions.map((reaction) => {
      const count = Number(post.reactions && post.reactions[reaction]) || 0;
      return `<button type="button" class="small-action ${post.myReaction === reaction ? 'active' : ''}" data-reaction="${reaction}" data-post="${esc(post.id)}" aria-pressed="${post.myReaction === reaction}">${labels[reaction]}${count ? ` · ${count}` : ''}</button>`;
    }).join('');
    const comments = state.commentsOpen.has(String(post.id)) ? `<div class="post-comments" data-comments-for="${esc(post.id)}"><div class="comment-list" id="comments-${esc(post.id)}"><p class="muted-copy">Loading comments…</p></div><form class="comment-form" data-comment-form="${esc(post.id)}"><label class="sr-only" for="comment-${esc(post.id)}">Add a comment</label><input id="comment-${esc(post.id)}" name="body" maxlength="1000" required placeholder="Add a comment"><button class="button button-outline" type="submit">Comment</button></form></div>` : '';
    return `<article class="card post-card" id="post-${esc(post.id)}" data-post-card="${esc(post.id)}">
      <div class="post-topline"><div><div class="post-flags">${flags}</div><h2 class="post-title">${esc(post.title)}</h2><p class="post-meta">Matric500 team · ${esc(dateText(post.createdAt))}</p></div><button type="button" class="small-action" data-report-post="${esc(post.id)}">Report</button></div>
      <p class="post-body">${esc(post.body)}</p>${image}
      <div class="post-actions">${reactionButtons}<button type="button" class="small-action" data-comments="${esc(post.id)}">Comments</button><button type="button" class="small-action" data-share="${esc(post.id)}">Share</button></div>
      ${comments}</article>`;
  }

  async function loadFeed() {
    try {
      const { posts } = await api('/api/socials/posts');
      state.posts = posts;
      $('feedPosts').innerHTML = posts.length ? posts.map(postMarkup).join('') : '<div class="card muted-copy">There are no community posts yet. Check back soon.</div>';
      if (location.hash.startsWith('#/post/')) {
        const id = decodeURIComponent(location.hash.slice('#/post/'.length));
        const post = document.querySelector(`[data-post-card="${CSS.escape(id)}"]`);
        if (post) { post.scrollIntoView({ behavior: 'smooth', block: 'center' }); post.classList.add('post-highlight'); }
      }
    } catch (error) {
      $('feedPosts').innerHTML = `<div class="card error-copy">${esc(messageFor(error))}</div>`;
    }
  }

  async function loadComments(postId) {
    try {
      const { comments } = await api(`/api/socials/posts/${encodeURIComponent(postId)}/comments`);
      const container = $(`comments-${postId}`);
      if (!container) return;
      container.innerHTML = comments.length ? comments.map((comment) => `<article class="comment"><strong>${esc(comment.name)}</strong><span>@${esc(comment.username)}</span><p>${esc(comment.body)}</p></article>`).join('') : '<p class="muted-copy">No comments yet.</p>';
    } catch (error) { toast(messageFor(error)); }
  }

  function conversationMarkup(conversation) {
    const name = displayName(conversation);
    return `<button type="button" class="conversation-item" data-open-conversation="${esc(conversation.convId)}" aria-current="${state.active && state.active.convId === conversation.convId ? 'true' : 'false'}">
      ${conversation.kind === 'dm' && conversation.peerAvatar ? `<span class="avatar"><img src="${esc(conversation.peerAvatar)}" alt=""></span>` : `<span class="avatar" aria-hidden="true">${esc(initials(name))}</span>`}<span class="conversation-copy"><strong>${esc(name)}</strong><span>${esc(conversation.preview || viewLabel(conversation.kind))}</span></span>
      ${conversation.unread ? `<span class="badge" aria-label="${Number(conversation.unread)} unread">${Number(conversation.unread) > 99 ? '99+' : Number(conversation.unread)}</span>` : ''}
    </button>`;
  }

  async function loadConversations() {
    try {
      const data = await api('/api/socials/conversations');
      state.conversations = data.conversations;
      const filter = $('conversationFilter').value.trim().toLowerCase();
      const visible = state.conversations.filter((item) => (state.chatFilter === 'all' || (state.chatFilter === 'dm' ? item.kind === 'dm' : item.kind !== 'dm')) && `${displayName(item)} ${item.preview || ''}`.toLowerCase().includes(filter));
      $('conversationList').innerHTML = visible.length ? visible.map(conversationMarkup).join('') : '<p class="muted-copy">No conversations yet. Find a classmate or group in Discover.</p>';
      updateUnread();
      if (state.active) {
        const refreshed = state.conversations.find((item) => item.convId === state.active.convId);
        if (refreshed) { state.active = refreshed; updateChatHeading(); }
        else clearActiveConversation();
      }
    } catch (error) { $('conversationList').innerHTML = `<p class="muted-copy">${esc(messageFor(error))}</p>`; }
  }

  function updateChatHeading() {
    if (!state.active) return;
    $('activeChatTitle').textContent = displayName(state.active);
    $('activeChatAvatar').innerHTML = state.active.kind === 'dm' && state.active.peerAvatar ? `<img src="${esc(state.active.peerAvatar)}" alt="">` : esc(initials(displayName(state.active)));
    $('activeChatAvatar').setAttribute('aria-label', `${displayName(state.active)} avatar`);
    const count = state.active.kind === 'league' ? `${state.active.grade ? `Grade ${state.active.grade}` : ''} · ${viewLabel(state.active.kind)}` : viewLabel(state.active.kind);
    $('activeChatSubtitle').textContent = count;
  }

  function clearActiveConversation() {
    state.active = null;
    state.cursor = null;
    $('chatEmpty').classList.remove('hidden');
    $('chatContent').classList.add('hidden');
    document.querySelector('.chat-workspace')?.classList.remove('mobile-chat-open');
  }

  function messageMarkup(message) {
    const mine = message.senderId === state.user.userId;
    const shared = message.sharedPostId ? `<a class="shared-post" href="/socials#/post/${encodeURIComponent(message.sharedPostId)}"><strong>${esc(message.postTitle || 'Matric500 update')}</strong><span>${esc(message.postBody || 'Open the shared post in Socials.')}</span></a>` : '';
    const body = message.deleted ? '<em>This message was deleted.</em>' : esc(message.body || '');
    const menu = message.deleted ? '' : `<div class="message-menu"><button type="button" data-delete-message="${esc(message.messageId || '')}">Delete</button><button type="button" data-report-message="${esc(message.messageId || '')}">Report</button></div>`;
    return `<article class="message ${mine ? 'mine' : ''}" data-message-id="${esc(message.messageId || '')}" data-client-id="${esc(message.clientId || '')}">
      ${!mine ? `<p class="message-author">${esc(message.senderName || 'Student')}</p>` : ''}
      <p class="message-body">${body}</p>${shared}<p class="message-time">${esc(new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(new Date(message.createdAt || Date.now())))}</p>${menu}</article>`;
  }

  async function selectConversation(convId) {
    const conversation = state.conversations.find((item) => item.convId === convId);
    if (!conversation) return;
    state.active = conversation;
    state.cursor = null;
    $('chatEmpty').classList.add('hidden');
    $('chatContent').classList.remove('hidden');
    document.querySelector('.chat-workspace').classList.add('mobile-chat-open');
    updateChatHeading();
    $('messageList').innerHTML = '<p class="muted-copy">Loading messages…</p>';
    $('chatStatus').textContent = '';
    try {
      const { messages } = await api(`/api/socials/conversations/${encodeURIComponent(convId)}/messages`);
      if (!state.active || state.active.convId !== convId) return;
      $('messageList').innerHTML = messages.map(messageMarkup).join('');
      $('messageList').scrollTop = $('messageList').scrollHeight;
      state.cursor = messages.length ? String(messages[0].messageId) : null;
      $('loadOlder').classList.toggle('hidden', messages.length < 50);
      if (state.socket && state.socket.connected) state.socket.emit('conversation:watch', { convId });
      if (messages.length) markRead(messages[messages.length - 1].messageId);
    } catch (error) { $('messageList').innerHTML = `<p class="muted-copy">${esc(messageFor(error))}</p>`; }
    document.querySelectorAll('.conversation-item').forEach((button) => button.setAttribute('aria-current', String(button.dataset.openConversation === convId)));
  }

  async function markRead(messageId) {
    if (!state.active || !messageId) return;
    try {
      if (state.socket && state.socket.connected) state.socket.emit('read', { convId: state.active.convId, messageId: String(messageId) });
      else await api(`/api/socials/conversations/${encodeURIComponent(state.active.convId)}/read`, { method: 'POST', body: JSON.stringify({ messageId: String(messageId) }) });
      const active = state.conversations.find((item) => item.convId === state.active.convId);
      if (active) active.unread = 0;
      updateUnread();
    } catch (error) { toast(messageFor(error)); }
  }

  async function loadOlder() {
    if (!state.active || !state.cursor) return;
    try {
      const { messages } = await api(`/api/socials/conversations/${encodeURIComponent(state.active.convId)}/messages?before=${encodeURIComponent(state.cursor)}`);
      if (!messages.length) { $('loadOlder').classList.add('hidden'); return; }
      $('messageList').insertAdjacentHTML('afterbegin', messages.map(messageMarkup).join(''));
      state.cursor = String(messages[0].messageId);
      $('loadOlder').classList.toggle('hidden', messages.length < 50);
    } catch (error) { toast(messageFor(error)); }
  }

  function receiveMessage(message) {
    if (!state.active || message.convId !== state.active.convId) {
      loadConversations();
      return;
    }
    if (message.clientId) {
      const optimistic = document.querySelector(`[data-client-id="${CSS.escape(message.clientId)}"]`);
      if (optimistic) optimistic.remove();
    }
    if (message.messageId && document.querySelector(`[data-message-id="${CSS.escape(String(message.messageId))}"]`)) return;
    const list = $('messageList');
    list.insertAdjacentHTML('beforeend', messageMarkup(message));
    list.scrollTop = list.scrollHeight;
    if (message.senderId !== state.user.userId) markRead(message.messageId);
    loadConversations();
  }

  function connectSocket() {
    if (!window.io) return;
    state.socket = window.io({ withCredentials: true });
    state.socket.on('connect', () => {
      if (state.active) state.socket.emit('conversation:watch', { convId: state.active.convId });
      $('chatStatus').textContent = '';
    });
    state.socket.on('connect_error', () => {
      $('chatStatus').textContent = 'Live chat reconnecting; messages can still send.';
    });
    state.socket.on('message:new', receiveMessage);
    state.socket.on('message:deleted', ({ messageId }) => {
      const item = document.querySelector(`[data-message-id="${CSS.escape(String(messageId))}"]`);
      if (item) item.outerHTML = messageMarkup({ messageId, deleted: true, senderId: '', createdAt: Date.now() });
    });
    state.socket.on('typing', (event) => {
      if (!state.active || event.convId !== state.active.convId) return;
      $('typingNotice').textContent = `${event.name || 'Someone'} is typing…`;
      clearTimeout(connectSocket.typingTimer);
      connectSocket.typingTimer = setTimeout(() => { $('typingNotice').textContent = ''; }, 1800);
    });
    state.socket.on('conv:new', () => loadConversations());
    state.socket.on('conv:updated', () => loadConversations());
    state.socket.on('conv:removed', ({ convId }) => {
      if (state.active && state.active.convId === convId) clearActiveConversation();
      loadConversations();
    });
    state.socket.on('unread:changed', () => loadConversations());
    state.socket.on('muted', () => toast('You have been muted from chat.'));
  }

  function newClientId() {
    return window.crypto && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }

  async function sendMessage(body, sharedPostId = null) {
    if (!state.active) return;
    const clientId = newClientId();
    const payload = { convId: state.active.convId, body, clientId, sharedPostId };
    const optimistic = {
      ...payload, messageId: '', senderId: state.user.userId, senderName: state.user.name,
      createdAt: new Date().toISOString(),
    };
    $('messageList').insertAdjacentHTML('beforeend', messageMarkup(optimistic));
    $('messageList').scrollTop = $('messageList').scrollHeight;
    $('chatStatus').textContent = '';
    const reconcile = (message) => {
      const node = document.querySelector(`[data-client-id="${CSS.escape(clientId)}"]`);
      if (node) node.outerHTML = messageMarkup(message);
      $('messageList').scrollTop = $('messageList').scrollHeight;
      loadConversations();
    };
    try {
      if (state.socket && state.socket.connected) {
        state.socket.timeout(7000).emit('message:send', payload, async (timeoutError, response) => {
          if (!timeoutError && response && response.ok) return reconcile(response.message);
          try {
            const result = await api(`/api/socials/conversations/${encodeURIComponent(payload.convId)}/messages`, { method: 'POST', body: JSON.stringify(payload) });
            reconcile(result.message);
          } catch (error) {
            document.querySelector(`[data-client-id="${CSS.escape(clientId)}"]`)?.remove();
            $('chatStatus').textContent = messageFor(error);
          }
        });
      } else {
        const result = await api(`/api/socials/conversations/${encodeURIComponent(payload.convId)}/messages`, { method: 'POST', body: JSON.stringify(payload) });
        reconcile(result.message);
      }
    } catch (error) {
      document.querySelector(`[data-client-id="${CSS.escape(clientId)}"]`)?.remove();
      $('chatStatus').textContent = messageFor(error);
    }
  }

  async function loadLeagues() {
    try {
      if (state.user.role === 'teacher') {
        const standings = await api('/api/socials/leaderboard');
        $('myLeague').innerHTML = '<p class="muted-copy">Teacher accounts can view aggregate school and grade performance, but do not have access to student league chats.</p>';
        $('leagueLeaderboard').innerHTML = standings.leagues.length ? standings.leagues.map((item) => `<div class="leader-row"><span class="leader-rank">${item.rank}</span><span><span class="leader-name">${esc(item.name)}</span><span class="leader-sub"> · ${item.members} learners</span></span><span class="leader-score">${item.averageDone} done</span></div>`).join('') : '<p class="muted-copy">No league data yet. Rankings appear when a league has at least three learners.</p>';
        return;
      }
      const [conversations, standings] = await Promise.all([
        api('/api/socials/conversations'), api('/api/socials/my-league/leaderboard'),
      ]);
      const league = conversations.conversations.find((item) => item.kind === 'league');
      $('myLeague').innerHTML = league
        ? `<div class="card-heading"><div><p class="eyebrow">YOUR AUTOMATIC LEAGUE</p><h2>${esc(league.name)}</h2><p class="muted-copy">${esc(league.preview || 'Your classmates share this league.')}</p></div><button type="button" class="button button-primary" data-open-conversation="${esc(league.convId)}">Open league chat</button></div>`
        : `<p class="muted-copy">Set your school and grade in <a href="/#profile">your profile</a> to join a league. If your school is missing, report it from profile settings.</p>`;
      $('leagueLeaderboard').innerHTML = standings.students.length ? standings.students.map((item) => `<div class="leader-row ${item.id===state.user.userId?'my-rank':''}"><span class="leader-rank">${item.rank}</span><span><span class="leader-name">${esc(item.name)}${item.id===state.user.userId?' · You':''}</span><span class="leader-sub"> @${esc(item.username || 'student')}</span></span><span class="leader-score">${Number(item.roadmapProgress)} done</span></div>`).join('') : '<p class="muted-copy">League rankings appear after your school and grade are set and your league has members.</p>';
    } catch (error) {
      $('myLeague').textContent = messageFor(error);
      $('leagueLeaderboard').textContent = messageFor(error);
    }
  }

  async function loadProfile(id = null) {
    try {
      const endpoint = id ? `/api/socials/profiles/${encodeURIComponent(id)}` : '/api/socials/me';
      const { profile } = id ? await api(endpoint) : await api(endpoint);
      state.profile = profile; state.viewedProfileId = id;
      const own = !id;
      const avatar = profile.avatarUrl ? `<img src="${esc(profile.avatarUrl)}" alt="${esc(profile.name)} profile photo">` : `<span>${esc(initials(profile.name))}</span>`;
      let actions = '';
      if (!own) {
        const follow = profile.followStatus === 'accepted' ? 'Following · Unfollow' : profile.followStatus === 'pending' ? 'Requested · Cancel' : profile.visibility === 'private' ? 'Request to follow' : 'Follow';
        const friend = profile.friends ? 'Friends' : profile.friendRequestStatus === 'pending' ? (profile.sentFriendRequest ? 'Request sent' : 'Respond to request') : 'Add friend';
        actions = `<div class="profile-actions"><button class="button button-primary" data-follow-user="${esc(profile.id)}">${follow}</button><button class="button button-outline" data-friend-user="${esc(profile.id)}" ${profile.friends || profile.friendRequestStatus ? 'disabled' : ''}>${friend}</button>${profile.friends ? `<button class="button button-outline" data-friend-remove="${esc(profile.id)}">Remove friend</button>` : ''}<button class="button button-outline" data-start-dm="${esc(profile.id)}">Message</button></div>`;
      }
      const form = own ? `<form id="profileEditForm" class="profile-edit-form"><label>Bio<textarea name="bio" maxlength="300" rows="3">${esc(profile.bio || '')}</textarea></label><label>Profile photo URL<input name="avatarUrl" type="url" maxlength="2048" value="${esc(profile.avatarUrl || '')}" placeholder="https://…"></label><label>Cover photo URL<input name="coverUrl" type="url" maxlength="2048" value="${esc(profile.coverUrl || '')}" placeholder="https://…"></label><label>Profile visibility<select name="visibility"><option value="public" ${profile.visibility === 'public' ? 'selected' : ''}>Public</option><option value="private" ${profile.visibility === 'private' ? 'selected' : ''}>Private</option></select></label><button class="button button-primary" type="submit">Save profile</button><span id="profileSaveStatus" role="status"></span></form>` : '';
      $('profileCard').innerHTML = `<div class="profile-cover">${profile.coverUrl ? `<img src="${esc(profile.coverUrl)}" alt="" loading="lazy">` : ''}</div><div class="profile-identity"><div class="profile-avatar">${avatar}</div><div class="profile-heading"><h2>${esc(profile.name)}</h2><p>@${esc(profile.username || 'student')} · ${profile.visibility === 'private' ? 'Private profile' : 'Public profile'}</p><div class="profile-stats"><span><strong>${Number(profile.followers || 0)}</strong> followers</span><span><strong>${Number(profile.following || 0)}</strong> following</span><span><strong>${Number(profile.friendsCount || 0)}</strong> friends</span></div></div></div>${profile.canViewRestricted === false ? '<p class="muted-copy">This is a private profile. Follow and wait for approval to view profile details.</p>' : `<p class="profile-bio">${esc(profile.bio || 'No bio added yet.')}</p><p class="muted-copy">${profile.grade ? `Grade ${esc(profile.grade)}` : ''}${profile.school ? ` · ${esc(profile.school)}` : ''}</p>`}${actions}${form}`;
      if (own) {
        const [follows, friends, close] = await Promise.all([api('/api/socials/follow-requests'),api('/api/socials/friend-requests'),api('/api/socials/close-friends')]);
        $('followRequests').innerHTML = follows.requests.length ? follows.requests.map(x=>`<div class="relationship-row"><span>${esc(x.name)} <small>@${esc(x.username)}</small></span><span><button class="small-action" data-follow-approve="${esc(x.id)}">Approve</button><button class="small-action" data-follow-decline="${esc(x.id)}">Decline</button></span></div>`).join('') : '<p class="muted-copy">No pending follow requests.</p>';
        $('friendRequests').innerHTML = friends.requests.length ? friends.requests.map(x=>`<div class="relationship-row"><span>${esc(x.name)} <small>@${esc(x.username)}</small></span><span><button class="small-action" data-friend-accept="${Number(x.id)}">Accept</button><button class="small-action" data-friend-decline="${Number(x.id)}">Decline</button></span></div>`).join('') : '<p class="muted-copy">No pending friend requests.</p>';
        $('closeFriendsList').innerHTML = close.friends.length ? close.friends.map(x=>`<div class="relationship-row"><span>${esc(x.name)} <small>@${esc(x.username)}</small></span><button class="small-action" data-close-remove="${esc(x.id)}">Remove</button></div>`).join('') : '<p class="muted-copy">Your Close Friends list is empty. Add people from your accepted friends list.</p>';
        const friendList=await api('/api/socials/friends');
        $('closeFriendsList').insertAdjacentHTML('beforeend', friendList.friends.filter(x=>!close.friends.some(c=>c.id===x.id)).map(x=>`<div class="relationship-row"><span>${esc(x.name)} <small>@${esc(x.username)}</small></span><button class="small-action" data-close-add="${esc(x.id)}">Add to Close Friends</button></div>`).join(''));
      }
    } catch (error) { $('profileCard').innerHTML = `<p class="error-copy">${esc(messageFor(error))}</p>`; }
  }

  async function loadSettings() {
    try {
      const data = await api('/api/socials/settings');
      $('dmPolicy').value = data.dmPolicy || 'everyone';
      $('schoolNotice').classList.toggle('hidden', !!data.schoolId);
      if (!data.schoolId) $('schoolNotice').innerHTML = 'You have not chosen a listed school yet. <a href="/#profile">Update your profile</a> to join your grade league, or report a missing school when you sign up.';
      const blocked = await api('/api/socials/blocked');
      $('blockedList').innerHTML = blocked.users.length
        ? blocked.users.map((person) => `<div class="blocked-person"><span>${esc(person.name)} <span class="subtle">@${esc(person.username)}</span></span><button type="button" class="button button-outline" data-unblock="${esc(person.id)}">Unblock</button></div>`).join('')
        : '<p class="muted-copy">You have not blocked anyone.</p>';
    } catch (error) { $('settingsStatus').textContent = messageFor(error); }
  }

  async function doSearch(query) {
    const results = $('searchResults');
    if (query.trim().length < 2) { results.innerHTML = '<div class="card muted-copy">Enter at least two characters to search.</div>'; return; }
    results.innerHTML = '<div class="card muted-copy">Searching…</div>';
    try {
      state.searchResult = await api(`/api/socials/search?q=${encodeURIComponent(query.trim())}`);
      renderSearchResults();
    } catch (error) { results.innerHTML = `<div class="card muted-copy">${esc(messageFor(error))}</div>`; }
  }

  async function loadDiscover(page = state.discoverPage) {
    if (state.user && state.user.role === 'teacher') return;
    const target = $('discoverHighlights');
    target.innerHTML = '<div class="card muted-copy">Loading study communities…</div>';
    try {
      const data = await api(`/api/socials/discover?page=${encodeURIComponent(page)}`);
      state.discoverPage = data.page;
      const section = (title, items, render, empty) => `<section class="card result-section"><h2>${title}</h2>${items.length ? items.map(render).join('') : `<p class="muted-copy">${empty}</p>`}</section>`;
      const group = (item, trending) => `<div class="result-row"><div><p class="result-name">${esc(item.name)}</p><p class="result-description">${esc(item.description || 'Public study group')}${item.subject ? ` · ${esc(item.subject)}` : ''}${trending ? ` · ${Number(item.recent_messages)} recent messages` : ` · ${Number(item.members)} members`}</p></div><button type="button" class="button button-outline" data-join-group="${esc(item.id)}">Join</button></div>`;
      const leagues = data.leagues || [];
      const sections = [
        section('Popular public groups', data.groups || [], (item) => group(item, false), 'No public groups found yet.'),
        section('Trending this week', data.trending || [], (item) => group(item, true), 'No groups have recent activity yet.'),
        section('School league overview', leagues, (item) => `<div class="leader-row"><span class="leader-rank">${item.rank}</span><span><span class="leader-name">${esc(item.name)}</span><span class="leader-sub"> · ${Number(item.members)} learners</span></span><span class="leader-score">${Number(item.averageDone)} done</span></div>`, 'No league data yet. Rankings appear when a league has at least three learners.'),
      ];
      if (data.page > 1 || data.hasMore) {
        sections.push(`<nav class="discover-pages" aria-label="Discover pages">${data.page > 1 ? `<button type="button" class="button button-outline" data-discover-page="${data.page - 1}">Previous</button>` : ''}<span class="subtle">Page ${data.page}</span>${data.hasMore ? `<button type="button" class="button button-outline" data-discover-page="${data.page + 1}">Next</button>` : ''}</nav>`);
      }
      target.innerHTML = sections.join('');
    } catch (error) {
      target.innerHTML = `<div class="card muted-copy">${esc(messageFor(error))}</div>`;
    }
  }

  function renderSearchResults() {
    const results = state.searchResult;
    if (!results) return;
    const subject = $('subjectFilter').value.trim().toLowerCase();
    const groups = results.groups.filter((group) => !subject || String(group.subject || '').toLowerCase() === subject);
    const part = (title, items, render, empty) => `<section class="card result-section"><h2>${title}</h2>${items.length ? items.map(render).join('') : `<p class="muted-copy">${empty}</p>`}</section>`;
    $('searchResults').innerHTML = [
      part('People', results.people, (person) => `<div class="result-row"><div><p class="result-name">${esc(person.name)}</p><p class="result-description">@${esc(person.username)}</p></div><div class="row-actions"><button type="button" class="button button-outline" data-view-profile="${esc(person.id)}">Profile</button><button type="button" class="button button-outline" data-start-dm="${esc(person.id)}">Message</button></div></div>`, 'No matching students.'),
      part('Public groups', groups, (group) => `<div class="result-row"><div><p class="result-name">${esc(group.name)}</p><p class="result-description">${esc(group.description || 'Open study group')}${group.subject ? ` · ${esc(group.subject)}` : ''}</p></div><button type="button" class="button button-outline" data-join-group="${esc(group.id)}">Join</button></div>`, 'No public groups match this search and subject.'),
      part('Official posts', results.posts, (post) => `<div class="result-row"><div><p class="result-name">${esc(post.title)}</p><p class="result-description">${esc(post.excerpt)}</p></div><a class="button button-outline" href="/socials#/post/${encodeURIComponent(post.id)}">Open</a></div>`, 'No matching posts.'),
    ].join('');
  }

  async function startDm(userId) {
    try {
      const result = await api('/api/socials/conversations/dm', { method: 'POST', body: JSON.stringify({ userId }) });
      await loadConversations();
      setSection('chats');
      await selectConversation(result.convId);
    } catch (error) { toast(messageFor(error)); }
  }

  async function openDetails() {
    if (!state.active) return;
    const current = state.active;
    $('detailsTitle').textContent = displayName(current);
    $('blockUserButton').classList.toggle('hidden', current.kind !== 'dm');
    $('leaveGroupButton').classList.toggle('hidden', current.kind !== 'group');
    $('deleteGroupButton').classList.toggle('hidden', current.kind !== 'group' || current.role !== 'owner');
    $('blockUserButton').dataset.blockTarget = current.peerId || '';
    $('leaveGroupButton').dataset.leave = current.convId;
    $('deleteGroupButton').dataset.deleteGroup = current.convId;
    if (current.kind !== 'group' && current.kind !== 'league') {
      $('detailsBody').innerHTML = '<p class="muted-copy">Direct messages are private between the two participants. You can block this person or report a message.</p>';
    } else {
      try {
        const { members } = await api(`/api/socials/conversations/${encodeURIComponent(current.convId)}/members`);
        const ownerFields = current.kind === 'group' && current.role === 'owner'
          ? `<form id="editGroupForm" class="settings-card"><label>Group name<input name="name" maxlength="80" value="${esc(current.name)}" required></label><label>Visibility<select name="visibility"><option value="public" ${current.visibility === 'public' ? 'selected' : ''}>Public</option><option value="private" ${current.visibility === 'private' ? 'selected' : ''}>Private</option></select></label><label>Description<textarea name="description" maxlength="500" rows="2">${esc(current.description || '')}</textarea></label><button class="button button-outline" type="submit">Save group</button></form>` : '';
        const invite = current.kind === 'group' && current.visibility === 'private'
          ? `<div class="result-row"><span class="subtle">Invite link</span><button type="button" class="button button-outline" data-copy-invite="${esc(current.inviteCode || '')}">Copy link</button></div>` : '';
        $('detailsBody').innerHTML = `${ownerFields}${invite}<h3>Members · ${members.length}</h3>${members.map((member) => `<div class="details-member"><span><strong>${esc(member.name)}</strong><small>@${esc(member.username)} · ${esc(member.role)}</small></span>${current.role === 'owner' && member.id !== current.ownerId ? `<span><button type="button" class="small-action" data-role-member="${esc(member.id)}" data-role="${member.role === 'moderator' ? 'member' : 'moderator'}">${member.role === 'moderator' ? 'Demote' : 'Make moderator'}</button><button type="button" class="small-action" data-remove-member="${esc(member.id)}">Remove</button></span>` : ''}</div>`).join('')}`;
      } catch (error) { $('detailsBody').textContent = messageFor(error); }
    }
    $('detailsDialog').showModal();
  }

  async function refreshUnread() {
    try {
      const { unread } = await api('/api/socials/unread');
      const count = Number(unread) || 0;
      const label = count > 99 ? '99+' : String(count);
      ['navUnread', 'mobileUnread'].forEach((id) => {
        const badge = $(id);
        badge.textContent = label;
        badge.classList.toggle('hidden', count === 0);
      });
      document.title = count ? `(${label}) Socials · Matric500` : 'Socials · Matric500';
    } catch { /* Notification polling is non-blocking. */ }
  }

  function updateUnread() {
    const total = state.conversations.reduce((sum, item) => sum + Number(item.unread || 0), 0);
    ['navUnread', 'mobileUnread'].forEach((id) => {
      const badge = $(id);
      badge.textContent = total > 99 ? '99+' : String(total);
      badge.classList.toggle('hidden', total === 0);
    });
  }

  async function loadSchools() {
    try {
      const { schools } = await api('/api/schools');
      state.schools = schools;
      const subjects = [...new Set((state.searchResult && state.searchResult.groups || []).map((group) => group.subject).filter(Boolean))].sort();
      $('subjectFilter').innerHTML = '<option value="">All subjects</option>' + subjects.map((subject) => `<option value="${esc(subject)}">${esc(subject)}</option>`).join('');
    } catch { /* School browsing does not block the rest of Socials. */ }
  }

  async function initialize() {
    try {
      const config = await api('/api/config');
      if (!config.user) { location.replace('/login.html'); return; }
      state.user = config.user;
      $('socialUserName').textContent = config.user.profile?.name || config.user.name || '';
      if (config.user.role === 'admin') $('socialAdminLink').classList.remove('hidden');
      if (config.user.role === 'admin') $('postComposer').classList.remove('hidden');
      if (config.user.role === 'teacher') {
        document.body.classList.add('teacher-mode');
        document.querySelectorAll('[data-section="chats"], [data-section="discover"], [data-section="settings"]').forEach((button) => button.classList.add('hidden'));
        document.querySelectorAll('[data-section="leagues"]').forEach((button) => { button.lastChild.textContent = ' Insights'; });
        $('chatsSection').classList.add('hidden');
        $('discoverSection').classList.add('hidden');
        $('settingsSection').classList.add('hidden');
        $('profileSection').classList.add('hidden');
        $('socialAside').classList.add('hidden');
      } else {
        connectSocket();
      }
      const initialLoads = [loadFeed()];
      if (config.user.role !== 'teacher') initialLoads.push(loadConversations(), loadSchools());
      await Promise.all(initialLoads);
      refreshUnread();
      setInterval(refreshUnread, 60000);
      const hash = location.hash;
      const join = hash.match(/^#\/join\/([A-Za-z0-9_-]{12,40})$/);
      const post = hash.match(/^#\/post\/([^/]+)$/);
      const section = hash.match(/^#\/(feed|chats|discover|leagues|profile|settings)$/);
      if (join) {
        try {
          const result = await api(`/api/socials/join/${encodeURIComponent(join[1])}`, { method: 'POST' });
          await loadConversations();
          setSection('chats');
          await selectConversation(result.convId);
          toast('You joined the group.');
        } catch (error) { setSection('discover'); toast(messageFor(error)); }
      } else if (post) setSection('feed', { keepHash: true });
      else setSection(section ? section[1] : 'feed', { keepHash: true });
    } catch (error) {
      if (error.message !== 'auth_required') {
        document.querySelector('.main-panel').innerHTML = `<section class="card"><h1>Socials could not load</h1><p>${esc(messageFor(error))}</p><a class="button button-primary" href="/">Return to Matric500</a></section>`;
      }
    }
  }

  document.addEventListener('click', async (event) => {
    const button = event.target.closest('button');
    if (!button) return;
    if (button.dataset.section) return setSection(button.dataset.section);
    if (button.dataset.gotoSection) return setSection(button.dataset.gotoSection);
    if (button.hasAttribute('data-open-create') || button.id === 'openCreateGroup') return $('groupDialog').showModal();
    if (button.hasAttribute('data-open-discover')) return setSection('discover');
    if (button.dataset.openConversation) return selectConversation(button.dataset.openConversation);
    if (button.id === 'chatBack') return document.querySelector('.chat-workspace').classList.remove('mobile-chat-open');
    if (button.id === 'chatInfo') return openDetails();
    if (button.id === 'refreshFeed') return loadFeed();
    if (button.dataset.comments) {
      const id = String(button.dataset.comments);
      if (state.commentsOpen.has(id)) state.commentsOpen.delete(id); else state.commentsOpen.add(id);
      await loadFeed();
      if (state.commentsOpen.has(id)) loadComments(id);
      return;
    }
    if (button.dataset.reaction) {
      try {
        const post = state.posts.find((item) => String(item.id) === button.dataset.post);
        const selected = post && post.myReaction === button.dataset.reaction;
        await api(`/api/socials/posts/${encodeURIComponent(button.dataset.post)}/reaction`, { method: 'PUT', body: JSON.stringify({ reaction: selected ? null : button.dataset.reaction }) });
        await loadFeed();
      } catch (error) { toast(messageFor(error)); }
      return;
    }
    if (button.dataset.share) {
      state.sharePost = state.posts.find((post) => String(post.id) === button.dataset.share);
      $('shareConversation').innerHTML = state.conversations.map((item) => `<option value="${esc(item.convId)}">${esc(displayName(item))}</option>`).join('');
      $('shareStatus').textContent = state.conversations.length ? '' : 'Start a chat or join a group before sharing to a conversation.';
      $('sendPostLink').disabled = !state.conversations.length;
      $('shareDialog').showModal();
      return;
    }
    if (button.dataset.reportPost) {
      const reason = window.prompt('Why are you reporting this post?');
      if (!reason) return;
      try { await api(`/api/socials/posts/${encodeURIComponent(button.dataset.reportPost)}/report`, { method: 'POST', body: JSON.stringify({ reason }) }); toast('Report sent to the moderation team.'); }
      catch (error) { toast(messageFor(error)); }
      return;
    }
    if (button.dataset.startDm) return startDm(button.dataset.startDm);
    if (button.dataset.viewProfile) { setSection('profile'); return loadProfile(button.dataset.viewProfile); }
    if (button.dataset.followUser) { try { const current=state.profile; if(current && current.followStatus){await api(`/api/socials/profiles/${encodeURIComponent(button.dataset.followUser)}/follow`,{method:'DELETE'});toast('Follow removed.');}else{const r=await api(`/api/socials/profiles/${encodeURIComponent(button.dataset.followUser)}/follow`,{method:'POST',body:'{}'});toast(r.status==='pending'?'Follow request sent.':'You are now following this profile.');} await loadProfile(button.dataset.followUser); } catch(e){toast(messageFor(e));} return; }
    if (button.dataset.friendRemove) { try { await api(`/api/socials/friends/${encodeURIComponent(button.dataset.friendRemove)}`,{method:'DELETE'}); await loadProfile(button.dataset.friendRemove); } catch(e){toast(messageFor(e));} return; }
    if (button.dataset.friendUser) { try { await api(`/api/socials/profiles/${encodeURIComponent(button.dataset.friendUser)}/friend-requests`,{method:'POST',body:'{}'}); toast('Friend request sent.'); await loadProfile(button.dataset.friendUser); } catch(e){toast(messageFor(e));} return; }
    if (button.dataset.followApprove || button.dataset.followDecline) { const id=button.dataset.followApprove||button.dataset.followDecline, action=button.dataset.followApprove?'approve':'decline'; try { await api(`/api/socials/follow-requests/${encodeURIComponent(id)}/${action}`,{method:'POST',body:'{}'}); await loadProfile(); } catch(e){toast(messageFor(e));} return; }
    if (button.dataset.friendAccept || button.dataset.friendDecline) { const id=button.dataset.friendAccept||button.dataset.friendDecline, action=button.dataset.friendAccept?'accept':'decline'; try { await api(`/api/socials/friend-requests/${encodeURIComponent(id)}/${action}`,{method:'POST',body:'{}'}); await loadProfile(); } catch(e){toast(messageFor(e));} return; }
    if (button.dataset.closeAdd) { try { await api(`/api/socials/close-friends/${encodeURIComponent(button.dataset.closeAdd)}`,{method:'POST',body:'{}'}); await loadProfile(); } catch(e){toast(messageFor(e));} return; }
    if (button.dataset.closeRemove) { try { await api(`/api/socials/close-friends/${encodeURIComponent(button.dataset.closeRemove)}`,{method:'DELETE'}); await loadProfile(); } catch(e){toast(messageFor(e));} return; }
    if (button.dataset.discoverPage) return loadDiscover(Number(button.dataset.discoverPage));
    if (button.dataset.joinGroup) {
      try {
        await api(`/api/socials/conversations/${encodeURIComponent(button.dataset.joinGroup)}/join`, { method: 'POST', body: JSON.stringify({}) });
        await loadConversations();
        toast('You joined the group.');
      } catch (error) { toast(messageFor(error)); }
      return;
    }
    if (button.dataset.deleteMessage) {
      try { await api(`/api/socials/messages/${encodeURIComponent(button.dataset.deleteMessage)}`, { method: 'DELETE' }); toast('Message deleted.'); }
      catch (error) { toast(messageFor(error)); }
      return;
    }
    if (button.dataset.reportMessage) {
      const reason = window.prompt('Why are you reporting this message?');
      if (!reason) return;
      try { await api(`/api/socials/messages/${encodeURIComponent(button.dataset.reportMessage)}/report`, { method: 'POST', body: JSON.stringify({ reason }) }); toast('Report sent to the moderation team.'); }
      catch (error) { toast(messageFor(error)); }
      return;
    }
    if (button.dataset.unblock) {
      try { await api(`/api/socials/blocks/${encodeURIComponent(button.dataset.unblock)}`, { method: 'DELETE' }); loadSettings(); }
      catch (error) { toast(messageFor(error)); }
      return;
    }
    if (button.dataset.blockTarget) {
      const id = button.dataset.blockTarget;
      if (!id) return toast('This direct message does not have a target user.');
      try { await api(`/api/socials/blocks/${encodeURIComponent(id)}`, { method: 'POST' }); $('detailsDialog').close(); toast('Person blocked.'); }
      catch (error) { toast(messageFor(error)); }
      return;
    }
    if (button.dataset.leave) {
      try { await api(`/api/socials/conversations/${encodeURIComponent(button.dataset.leave)}/leave`, { method: 'POST', body: JSON.stringify({}) }); $('detailsDialog').close(); clearActiveConversation(); loadConversations(); }
      catch (error) { toast(messageFor(error)); }
      return;
    }
    if (button.dataset.deleteGroup) {
      if (!window.confirm('Delete this group and its messages? This cannot be undone.')) return;
      try { await api(`/api/socials/conversations/${encodeURIComponent(button.dataset.deleteGroup)}`, { method: 'DELETE' }); $('detailsDialog').close(); clearActiveConversation(); loadConversations(); }
      catch (error) { toast(messageFor(error)); }
      return;
    }
    if (button.dataset.roleMember) {
      try {
        await api(`/api/socials/conversations/${encodeURIComponent(state.active.convId)}/members/${encodeURIComponent(button.dataset.roleMember)}`, { method: 'PATCH', body: JSON.stringify({ role: button.dataset.role }) });
        openDetails();
      } catch (error) { toast(messageFor(error)); }
      return;
    }
    if (button.dataset.removeMember) {
      if (!window.confirm('Remove this member for seven days?')) return;
      try {
        await api(`/api/socials/conversations/${encodeURIComponent(state.active.convId)}/members/${encodeURIComponent(button.dataset.removeMember)}`, { method: 'DELETE' });
        openDetails();
      } catch (error) { toast(messageFor(error)); }
      return;
    }
    if (button.dataset.copyInvite !== undefined) {
      const code = button.dataset.copyInvite;
      try {
        await navigator.clipboard.writeText(`${location.origin}/socials#/join/${code}`);
        toast('Invite link copied.');
      } catch { toast('Could not copy the invite link.'); }
      return;
    }
    if (button.hasAttribute('data-close-dialog')) {
      button.closest('dialog')?.close();
    }
  });

  document.addEventListener('submit', async (event) => {
    const form = event.target;
    if (form.id === 'profileEditForm') {
      event.preventDefault(); const data=new FormData(form); const button=form.querySelector('button[type=submit]'); button.disabled=true; $('profileSaveStatus').textContent='Saving…';
      try { await api('/api/socials/me',{method:'PUT',body:JSON.stringify({bio:data.get('bio'),avatarUrl:data.get('avatarUrl'),coverUrl:data.get('coverUrl'),visibility:data.get('visibility')})}); $('profileSaveStatus').textContent='Profile saved.'; await loadProfile(); } catch(e){$('profileSaveStatus').textContent=messageFor(e);} finally{button.disabled=false;} return;
    }
    if (form.id === 'postComposer') {
      event.preventDefault();
      const button = form.querySelector('button[type="submit"]');
      button.disabled = true;
      $('postStatus').textContent = 'Publishing…';
      try {
        await api('/api/admin/news', { method: 'POST', body: JSON.stringify({ title: $('postTitle').value, body: $('postBody').value, published: true, pinned: $('postPinned').checked, announcement: $('postAnnouncement').checked }) });
        form.reset();
        $('postStatus').textContent = 'Post published.';
        await loadFeed();
      } catch (error) { $('postStatus').textContent = messageFor(error); }
      finally { button.disabled = false; }
      return;
    }
    if (form.id === 'searchForm') {
      event.preventDefault();
      await doSearch($('discoverQuery').value);
      return;
    }
    if (form.id === 'groupForm') {
      event.preventDefault();
      const button = form.querySelector('button[type="submit"]');
      button.disabled = true;
      $('groupStatus').textContent = 'Creating…';
      try {
        const result = await api('/api/socials/conversations', { method: 'POST', body: JSON.stringify({ name: $('groupName').value, description: $('groupDescription').value, visibility: $('groupVisibility').value, subject: $('groupSubject').value }) });
        form.reset();
        $('groupDialog').close();
        await loadConversations();
        setSection('chats');
        await selectConversation(result.conversation.convId);
      } catch (error) { $('groupStatus').textContent = messageFor(error); }
      finally { button.disabled = false; }
      return;
    }
    if (form.id === 'messageForm') {
      event.preventDefault();
      const text = $('messageInput').value.trim();
      if (!text) return;
      $('messageInput').value = '';
      sendMessage(text);
      return;
    }
    if (form.id === 'joinForm') {
      event.preventDefault();
      try {
        const { convId } = await api(`/api/socials/join/${encodeURIComponent($('inviteCode').value.trim())}`, { method: 'POST' });
        $('inviteCode').value = '';
        await loadConversations();
        setSection('chats');
        selectConversation(convId);
        toast('You joined the group.');
      } catch (error) { toast(messageFor(error)); }
      return;
    }
    if (form.id === 'editGroupForm') {
      event.preventDefault();
      const data = new FormData(form);
      try {
        const result = await api(`/api/socials/conversations/${encodeURIComponent(state.active.convId)}`, {
          method: 'PATCH',
          body: JSON.stringify({ name: data.get('name'), visibility: data.get('visibility'), description: data.get('description') }),
        });
        state.active = { ...state.active, ...result.conversation };
        updateChatHeading();
        await loadConversations();
        openDetails();
      } catch (error) { toast(messageFor(error)); }
      return;
    }
    if (form.matches('[data-comment-form]')) {
      event.preventDefault();
      const postId = form.dataset.commentForm;
      const body = new FormData(form).get('body');
      try { await api(`/api/socials/posts/${encodeURIComponent(postId)}/comments`, { method: 'POST', body: JSON.stringify({ body }) }); form.reset(); loadComments(postId); }
      catch (error) { toast(messageFor(error)); }
    }
  });

  $('dmPolicy').addEventListener('change', async () => {
    try {
      await api('/api/socials/settings', { method: 'PATCH', body: JSON.stringify({ dmPolicy: $('dmPolicy').value }) });
      $('settingsStatus').textContent = 'Direct message preference saved.';
    } catch (error) { $('settingsStatus').textContent = messageFor(error); }
  });
  $('conversationFilter').addEventListener('input', () => {
    const q = $('conversationFilter').value.trim().toLowerCase();
    const filtered = state.conversations.filter((item) => (state.chatFilter === 'all' || (state.chatFilter === 'dm' ? item.kind === 'dm' : item.kind !== 'dm')) && `${displayName(item)} ${item.preview || ''}`.toLowerCase().includes(q));
    $('conversationList').innerHTML = filtered.length ? filtered.map(conversationMarkup).join('') : '<p class="muted-copy">No matching conversations.</p>';
  });
  $('subjectFilter').addEventListener('change', renderSearchResults);
  document.querySelectorAll('[data-chat-filter]').forEach((button)=>button.addEventListener('click',()=>{state.chatFilter=button.dataset.chatFilter;document.querySelectorAll('[data-chat-filter]').forEach(b=>b.setAttribute('aria-pressed',String(b===button)));$('conversationFilter').dispatchEvent(new Event('input'));}));
  $('messageInput').addEventListener('input', () => {
    if (state.socket && state.socket.connected && state.active) state.socket.emit('typing', { convId: state.active.convId });
  });
  $('messageInput').addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey && window.matchMedia('(min-width: 761px)').matches) {
      event.preventDefault();
      $('messageForm').requestSubmit();
    }
  });
  $('loadOlder').addEventListener('click', loadOlder);
  $('copyPostLink').addEventListener('click', async () => {
    if (!state.sharePost) return;
    try {
      await navigator.clipboard.writeText(`${location.origin}/socials#/post/${encodeURIComponent(state.sharePost.id)}`);
      $('shareStatus').textContent = 'Post link copied.';
    } catch { $('shareStatus').textContent = 'Could not copy the post link.'; }
  });
  $('sendPostLink').addEventListener('click', async () => {
    if (!state.sharePost || !$('shareConversation').value) return;
    const conversation = state.conversations.find((item) => item.convId === $('shareConversation').value);
    if (!conversation) return;
    $('shareDialog').close();
    setSection('chats');
    await selectConversation(conversation.convId);
    await sendMessage('Shared a Matric500 post', state.sharePost.id);
  });
  $('socialSignOut').addEventListener('click', async () => {
    try { await api('/api/auth/logout', { method: 'POST', body: '{}' }); } catch { /* Navigation still clears the browser session. */ }
    location.replace('/login.html');
  });
  window.addEventListener('hashchange', () => {
    const section = location.hash.match(/^#\/(feed|chats|discover|leagues|profile|settings)$/);
    if (section) setSection(section[1], { keepHash: true });
    else if (location.hash.startsWith('#/post/')) { setSection('feed', { keepHash: true }); loadFeed(); }
  });

  initialize();
})();
