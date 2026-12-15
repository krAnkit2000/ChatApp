import { initializeApp } from "https://www.gstatic.com/firebasejs/10.8.1/firebase-app.js";
import { getDatabase, ref, push, set, update, remove, onValue, onChildAdded, onChildChanged, onDisconnect, serverTimestamp }
    from "https://www.gstatic.com/firebasejs/10.8.1/firebase-database.js";
import firebaseConfig from './firebase.js';

const app = initializeApp(firebaseConfig);
const db = getDatabase(app);

const LIFETIME = 60000; // messages are deleted from the database after 60 sec
const myId = Math.random().toString(36).slice(2) + Date.now().toString(36);

let currentUser = "";
let currentChatId = "";
let replyToMessage = null;
let editingKey = null;
let serverOffset = 0;
let pendingPhotoData = null;
let isViewOnce = false;
let activeViewOnceKey = null;
let wasOffline = false;
let audioCtx = null;
const localMessages = {};
const unread = new Set();

const $ = (id) => document.getElementById(id);
const setupScreen = $('setup-screen');
const chatScreen = $('chat-screen');
const usernameInput = $('username');
const chatIdInput = $('chat-id-input');
const messagesContainer = $('messages-container');
const messageInput = $('message-input');
const generateIdBtn = $('generate-id-btn');
const idError = $('id-error');

const photoInput = $('photo-input');
const attachBtn = $('attach-btn');
const previewModal = $('preview-modal');
const previewModalImg = $('preview-modal-img');
const previewCaption = $('preview-caption');
const previewVoBtn = $('preview-vo-btn');
const confirmSendPhoto = $('confirm-send-photo');
const photoModal = $('photo-modal');
const photoModalImg = $('photo-modal-img');

const SOUNDS = {
    ding:  [[880, 0, 0.22, 'sine'], [1175, 0.13, 0.22, 'sine']],
    pop:   [[600, 0, 0.12, 'triangle']],
    bell:  [[1318, 0, 0.5, 'sine'], [1760, 0.05, 0.45, 'sine']],
    chime: [[784, 0, 0.2, 'sine'], [988, 0.15, 0.2, 'sine'], [1319, 0.3, 0.3, 'sine']]
};
const SOUND = 'chime';

onValue(ref(db, '.info/serverTimeOffset'), (s) => { serverOffset = s.val() || 0; });

// ----- Online / offline status -----
function announce(event) {
    set(push(ref(db, 'messages/' + currentChatId)), {
        system: true, event, uid: myId, user: currentUser, createdAt: serverTimestamp()
    }).catch(showError);
}

// If this device disconnects (tab closed, no internet), the server posts "went offline"
function armOfflineNotice() {
    onDisconnect(push(ref(db, 'messages/' + currentChatId))).set({
        system: true, event: 'offline', uid: myId, user: currentUser, createdAt: serverTimestamp()
    }).catch(console.error);
}

onValue(ref(db, '.info/connected'), (s) => {
    if (!currentChatId) return;
    if (s.val()) {
        armOfflineNotice();
        if (wasOffline) { wasOffline = false; announce('online'); }
    } else {
        wasOffline = true;
    }
});

// ----- Sound + notifications -----
function unlockAudio() {
    try {
        audioCtx ||= new (window.AudioContext || window.webkitAudioContext)();
        audioCtx.resume?.();
    } catch {}
}

function beep() {
    try {
        unlockAudio();
        const t = audioCtx.currentTime;
        SOUNDS[SOUND].forEach(([freq, delay, len, type]) => {
            const osc = audioCtx.createOscillator();
            const gain = audioCtx.createGain();
            osc.type = type;
            osc.frequency.value = freq;
            osc.connect(gain);
            gain.connect(audioCtx.destination);
            gain.gain.setValueAtTime(0.0001, t + delay);
            gain.gain.exponentialRampToValueAtTime(0.2, t + delay + 0.02);
            gain.gain.exponentialRampToValueAtTime(0.0001, t + delay + len);
            osc.start(t + delay);
            osc.stop(t + delay + len + 0.03);
        });
    } catch {}
}
async function notify(title, body) {
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    try {
        const reg = await navigator.serviceWorker?.getRegistration();
        if (reg) reg.showNotification(title, { body, tag: 'chat-msg' });
        else new Notification(title, { body, tag: 'chat-msg' });
    } catch (err) { console.error(err); }
}

// ----- Setup screen -----
chatIdInput.addEventListener('input', () => {
    const val = chatIdInput.value.trim();
    generateIdBtn.classList.toggle('hidden', val.length > 0);

    if (val.length >= 4 && idError) {
        idError.classList.add('hidden');
        chatIdInput.style.borderColor = '';
    }
});

generateIdBtn.addEventListener('click', () => {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ123456789';
    chatIdInput.value = Array.from({ length: 8 },
        () => chars[Math.floor(Math.random() * chars.length)]).join('');

    generateIdBtn.classList.add('hidden');
    if (idError) idError.classList.add('hidden');
    chatIdInput.style.borderColor = '';
});

$('join-btn').addEventListener('click', (e) => {
    e.preventDefault();
    const name = usernameInput.value.trim();
    const room = chatIdInput.value.trim().toUpperCase();

    if (!name) {
        alert("Please enter your name.");
        usernameInput.focus();
        return;
    }

    if (room.length < 4) {
        const msg = "Enter at least 4 letters, numbers, or a mix of both.";
        if (idError) {
            idError.textContent = msg;
            idError.classList.remove('hidden');
        } else {
            alert(msg);
        }
        chatIdInput.style.borderColor = '#dc2626';
        chatIdInput.focus();
        return;
    }

    if (!/^[A-Z0-9_-]+$/.test(room)) {
        const msg = "Use only letters, numbers, - or _.";
        if (idError) {
            idError.textContent = msg;
            idError.classList.remove('hidden');
        } else {
            alert(msg);
        }
        chatIdInput.style.borderColor = '#dc2626';
        return;
    }

    if (idError) idError.classList.add('hidden');
    currentUser = name;
    currentChatId = room;
    setupScreen.classList.add('hidden');
    chatScreen.classList.remove('hidden');
    $('display-chat-id').textContent = room;

    // Runs inside the click, so the browser allows sound and notification permission
    unlockAudio();
    if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission();
    navigator.serviceWorker?.register('sw.js').catch(console.error);

    listenMessages();
    armOfflineNotice();
    announce('joined');
});

// ----- Photo Select -> Preview Modal -> Send -----
function compressImage(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = (e) => {
            const img = new Image();
            img.onload = () => {
                const maxW = 800;
                const scale = Math.min(1, maxW / img.width);
                const canvas = document.createElement('canvas');
                canvas.width = img.width * scale;
                canvas.height = img.height * scale;
                canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
                resolve(canvas.toDataURL('image/jpeg', 0.72));
            };
            img.onerror = reject;
            img.src = e.target.result;
        };
        reader.onerror = reject;
        reader.readAsDataURL(file);
    });
}

if (attachBtn && photoInput) {
    attachBtn.addEventListener('click', () => photoInput.click());

    photoInput.addEventListener('change', async () => {
        const file = photoInput.files[0];
        photoInput.value = '';
        if (!file || !file.type.startsWith('image/')) return;

        try {
            attachBtn.disabled = true;
            pendingPhotoData = await compressImage(file);
            isViewOnce = false;
            previewVoBtn?.classList.remove('active');
            previewCaption.value = messageInput.value.trim();
            previewModalImg.src = pendingPhotoData;
            previewModal.classList.remove('hidden');
            previewCaption.focus();
        } catch (err) {
            showError(err);
        } finally {
            attachBtn.disabled = false;
        }
    });
}

previewVoBtn?.addEventListener('click', () => {
    isViewOnce = !isViewOnce;
    previewVoBtn.classList.toggle('active', isViewOnce);
});

function closePreviewModal() {
    if (!previewModal) return;
    previewModal.classList.add('hidden');
    previewModalImg.src = '';
    pendingPhotoData = null;
    isViewOnce = false;
    previewVoBtn?.classList.remove('active');
}

$('close-preview-modal')?.addEventListener('click', closePreviewModal);

async function sendPendingPhoto() {
    if (!pendingPhotoData) return;
    const imageData = pendingPhotoData;
    const caption = previewCaption.value.trim();
    const viewOnceFlag = isViewOnce;
    const reply = replyToMessage;

    closePreviewModal();
    messageInput.value = ''; autoGrow();
    cancelReply();

    try {
        await set(push(ref(db, 'messages/' + currentChatId)), {
            uid: myId,
            user: currentUser,
            text: caption,
            image: imageData,
            viewOnce: viewOnceFlag,
            opened: false,
            createdAt: serverTimestamp(),
            replyTo: reply
        });
    } catch (err) {
        showError(err);
    }
}

confirmSendPhoto?.addEventListener('click', sendPendingPhoto);
previewCaption?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
        e.preventDefault();
        sendPendingPhoto();
    }
});

// ----- Send Text (or save an edit) -----
function sendMessage() {
    const text = messageInput.value.trim();
    if (!text) return;

    if (editingKey) {
        const key = editingKey;
        const changed = text !== localMessages[key]?.text;
        cancelReply();
        messageInput.value = ''; autoGrow();
        if (changed) {
            update(ref(db, `messages/${currentChatId}/${key}`), { text, edited: true }).catch(showError);
        }
        return;
    }

    const reply = replyToMessage;
    messageInput.value = ''; autoGrow();
    cancelReply();
    messageInput.focus();

    set(push(ref(db, 'messages/' + currentChatId)), {
        uid: myId,
        user: currentUser,
        text,
        createdAt: serverTimestamp(),
        replyTo: reply
    }).catch(showError);
}

function autoGrow() {
    messageInput.style.height = 'auto';
    messageInput.style.height = Math.min(messageInput.scrollHeight, 120) + 'px';
}
messageInput.addEventListener('input', autoGrow);

$('send-btn').addEventListener('click', sendMessage);
messageInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && matchMedia('(hover: hover)').matches) {
        e.preventDefault();
        sendMessage();
    }
});

// ----- Receive -----
function listenMessages() {
    const roomRef = ref(db, 'messages/' + currentChatId);
    onChildAdded(roomRef, handleMessage, showError);
    onChildChanged(roomRef, handleMessage, showError);
}

const isActive = () => document.visibilityState === 'visible' && document.hasFocus();

// Tell the sender: delivered (always) and read (only if this chat is on screen)
function sendReceipt(key, age) {
    if (age > LIFETIME - 2000) return; // about to expire, a write would recreate the message
    const patch = { [`deliveredTo/${myId}`]: true };
    if (isActive()) patch[`readBy/${myId}`] = true;
    else unread.add(key);
    update(ref(db, `messages/${currentChatId}/${key}`), patch).catch(console.error);
}

function markAllRead() {
    if (!isActive()) return;
    unread.forEach((key) => {
        const m = localMessages[key];
        if (m && Date.now() + serverOffset - m.createdAt < LIFETIME - 2000) {
            update(ref(db, `messages/${currentChatId}/${key}`), { [`readBy/${myId}`]: true }).catch(console.error);
        }
    });
    unread.clear();
}
document.addEventListener('visibilitychange', markAllRead);
window.addEventListener('focus', markAllRead);

function handleMessage(snap) {
    const key = snap.key;
    const data = snap.val();
    const msgRef = ref(db, `messages/${currentChatId}/${key}`);

    // Someone deleted it: remove from every screen
    if (data.deleted) {
        delete localMessages[key];
        $(`msg-${key}`)?.remove();
        setTimeout(() => remove(msgRef).catch(showError), 5000);
        return;
    }

    // Leftover node without a sender (late receipt write): clean it up
    if (!data.uid) {
        remove(msgRef).catch(console.error);
        return;
    }

    if (localMessages[key]) {
        const old = localMessages[key];
        localMessages[key] = data;

        // View Once photo was opened: update "Opened" on every screen
        if (!old.opened && data.opened) {
            const pill = $(`msg-${key}`)?.querySelector('.view-once-pill');
            if (pill) {
                pill.classList.add('opened');
                pill.innerHTML = '<span class="vo-badge">1</span> Opened';
                pill.onclick = null;
            }
        }
        if (old.text !== data.text) refreshText(key, data);
        paintMeta(key); // ticks and "edited"
        return;
    }

    const age = Date.now() + serverOffset - data.createdAt;
    if (age >= LIFETIME) {
        remove(msgRef).catch(showError);
        return;
    }

    localMessages[key] = data;
    renderMessage(data, key);
    setTimeout(() => remove(msgRef).catch(showError), LIFETIME - Math.max(age, 0));

    if (data.uid !== myId && !data.system) {
        sendReceipt(key, age);
        if (age < 4000) { // a fresh message, not history loaded when joining
            beep();
            if (document.hidden) notify(data.user, data.image ? '📷 Photo' : (data.text || '').slice(0, 120));
        }
    }
}

// textContent is used so nobody can run HTML/script through a message
function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
}

function renderSystem(data, key) {
    const labels = { joined: 'joined the chat', offline: 'went offline', online: 'is back online' };
    const who = data.uid === myId ? 'You' : data.user;
    const pill = el('div', 'sys-msg', `${who} ${labels[data.event] || ''}`);
    pill.id = `msg-${key}`;
    messagesContainer.append(pill);
    messagesContainer.scrollTop = messagesContainer.scrollHeight;
}

// Time, "edited" label and ticks (✓ sent, ✓✓ delivered, blue ✓✓ read)
function paintMeta(key) {
    const m = localMessages[key];
    const box = $(`msg-${key}`)?.querySelector('.msg-time');
    if (!m || !box) return;
    const time = new Date(m.createdAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    box.textContent = (m.edited ? 'edited · ' : '') + time;
    if (m.uid === myId) {
        const read = !!m.readBy, delivered = !!m.deliveredTo;
        box.append(el('span', `tick${read ? ' read' : ''}`, read || delivered ? '✓✓' : '✓'));
    }
}

function refreshText(key, data) {
    const msg = $(`msg-${key}`);
    const p = msg?.querySelector(':scope > p');
    if (!p) return;
    p.textContent = data.text;
    msg.querySelector(':scope > .read-more')?.remove();
    p.classList.remove('clamp');
    addReadMore(msg);
}

function renderMessage(data, key) {
    if (data.system) return renderSystem(data, key);

    const isMine = data.uid === myId;
    const msg = el('div', `message ${isMine ? 'mine' : 'other'}`);
    msg.id = `msg-${key}`;

    if (!isMine) msg.append(el('strong', '', data.user));

    if (data.replyTo) {
        const box = el('div', 'reply-content');
        box.append(el('small', '', '↳ ' + data.replyTo.user), el('p', '', data.replyTo.text));
        msg.append(box);
    }

    // Photo (normal or View Once)
    if (data.image) {
        if (data.viewOnce) {
            const pill = el('div', `view-once-pill ${data.opened ? 'opened' : ''}`);
            pill.innerHTML = data.opened
                ? '<span class="vo-badge">1</span> Opened'
                : '<span class="vo-badge">1</span> Photo';

            if (!data.opened) {
                pill.onclick = () => {
                    if (isMine) return alert("View Once media cannot be previewed by the sender.");
                    openPhotoModal(data, key, true);
                };
            }
            msg.append(pill);
        } else {
            const img = el('img', 'msg-photo');
            img.src = data.image;
            img.alt = 'Photo';
            img.onclick = () => openPhotoModal(data, key, false);
            msg.append(img);
        }
    }

    const arrow = el('button', 'msg-arrow', '⌄');
    arrow.setAttribute('aria-label', 'Message options');
    arrow.onclick = () => {
        const r = arrow.getBoundingClientRect();
        openMenu(key, r.left, r.bottom);
    };

    // A View Once caption is only shown after opening, not in the bubble
    const showCaptionInBubble = data.text && !(data.image && data.viewOnce);
    if (showCaptionInBubble) msg.append(el('p', '', data.text));

    msg.append(el('span', 'msg-time', ''), arrow);

    addLongPress(msg, key);
    addSwipe(msg, key);
    messagesContainer.append(msg);
    paintMeta(key);
    if (showCaptionInBubble) addReadMore(msg);
    messagesContainer.scrollTop = messagesContainer.scrollHeight;
}

// ----- Photo Fullscreen Viewer -----
function openPhotoModal(data, key, isOneTime) {
    if (!photoModal || !photoModalImg) return;
    $('photo-modal-user').textContent = `${data.user}${isOneTime ? ' • View Once' : ''}`;
    photoModalImg.src = data.image;

    const capEl = $('photo-modal-caption');
    if (capEl) {
        if (data.text) {
            capEl.textContent = data.text;
            capEl.classList.remove('hidden');
        } else {
            capEl.textContent = '';
            capEl.classList.add('hidden');
        }
    }

    photoModal.classList.remove('hidden');
    activeViewOnceKey = isOneTime ? key : null;
}

function closePhotoModal() {
    if (!photoModal || !photoModalImg) return;
    photoModal.classList.add('hidden');
    photoModalImg.src = '';

    const capEl = $('photo-modal-caption');
    if (capEl) {
        capEl.textContent = '';
        capEl.classList.add('hidden');
    }

    // Closing a View Once photo deletes image + caption from Firebase and marks it "Opened"
    if (activeViewOnceKey) {
        const key = activeViewOnceKey;
        activeViewOnceKey = null;
        update(ref(db, `messages/${currentChatId}/${key}`), {
            opened: true,
            image: null,
            text: ''
        }).catch(showError);
    }
}

$('close-photo-modal')?.addEventListener('click', closePhotoModal);

// ----- Read more -----
function addReadMore(msg) {
    const text = msg.querySelector(':scope > p');
    if (!text) return;
    text.classList.add('clamp');
    if (text.scrollHeight <= text.clientHeight + 2) {
        text.classList.remove('clamp'); // short message
        return;
    }
    const btn = el('button', 'read-more', 'Read more');
    btn.onclick = () => {
        const closed = text.classList.toggle('clamp');
        btn.textContent = closed ? 'Read more' : 'Read less';
    };
    text.after(btn);
}

// ----- Swipe to reply -----
function addSwipe(node, key) {
    let x = 0, y = 0, dx = 0;
    node.addEventListener('touchstart', (e) => {
        x = e.touches[0].clientX;
        y = e.touches[0].clientY;
        dx = 0;
    }, { passive: true });
    node.addEventListener('touchmove', (e) => {
        const moveX = e.touches[0].clientX - x;
        const moveY = Math.abs(e.touches[0].clientY - y);
        dx = moveX > moveY ? Math.min(moveX, 70) : 0;
        node.style.transform = `translateX(${dx}px)`;
    }, { passive: true });
    const end = () => {
        if (dx > 50) setReply(key);
        node.style.transform = '';
        dx = 0;
    };
    node.addEventListener('touchend', end);
    node.addEventListener('touchcancel', () => { dx = 0; end(); });
}

// ----- Reply / Edit -----
function setReply(key) {
    const m = localMessages[key];
    if (!m) return;
    if (editingKey) messageInput.value = ''; autoGrow(); // leaving edit mode
    cancelReply();
    const preview = (m.image && m.viewOnce) ? '📷 Photo' : (m.text || (m.image ? '📷 Photo' : ''));
    replyToMessage = { user: m.user, text: preview };
    $('reply-text').textContent = `${m.user}: ${preview}`;
    $('reply-bar').classList.remove('hidden');
    messageInput.focus();
}

function startEdit(key) {
    const m = localMessages[key];
    if (!m) return;
    cancelReply();
    editingKey = key;
    messageInput.value = m.text; autoGrow();
    $('reply-text').textContent = '✏️ Editing message';
    $('reply-bar').classList.remove('hidden');
    messageInput.focus();
}

function cancelReply() {
    replyToMessage = null;
    editingKey = null;
    $('reply-bar').classList.add('hidden');
}

$('cancel-reply').addEventListener('click', () => {
    if (editingKey) messageInput.value = ''; autoGrow();
    cancelReply();
});

// ----- WhatsApp-style menu -----
function closeMenu() {
    $('msg-menu')?.remove();
}

function openMenu(key, x, y) {
    closeMenu();
    const m = localMessages[key];
    if (!m) return;

    const menu = el('div', 'msg-menu');
    menu.id = 'msg-menu';
    const add = (label, action, className) => {
        const item = el('button', className, label);
        item.onclick = () => { closeMenu(); action(); };
        menu.append(item);
    };

    add('Reply', () => setReply(key));
    if (m.text && !(m.image && m.viewOnce)) {
        add('Copy', () => navigator.clipboard.writeText(m.text).catch(console.error));
    }
    if (m.uid === myId && m.text && !m.image) add('Edit', () => startEdit(key));
    add('Delete for me', () => deleteForMe(key), 'danger');
    if (m.uid === myId) add('Delete for everyone', () => deleteForEveryone(key), 'danger');

    document.body.append(menu);
    // Keep the menu inside the chat box; open upwards if there is no room below
    const box = chatScreen.getBoundingClientRect();
    const w = menu.offsetWidth, h = menu.offsetHeight;
    const left = x + w > box.right - 8 ? x - w : x;
    const top = y + h > box.bottom - 8 ? y - h : y;
    menu.style.left = Math.max(box.left + 8, Math.min(left, box.right - w - 8)) + 'px';
    menu.style.top = Math.max(box.top + 8, Math.min(top, box.bottom - h - 8)) + 'px';
}

function addLongPress(node, key) {
    let timer, x = 0, y = 0;
    const stop = () => clearTimeout(timer);
    node.addEventListener('touchstart', (e) => {
        x = e.touches[0].clientX;
        y = e.touches[0].clientY;
        timer = setTimeout(() => openMenu(key, x, y), 450);
    }, { passive: true });
    node.addEventListener('touchmove', (e) => {
        if (Math.hypot(e.touches[0].clientX - x, e.touches[0].clientY - y) > 10) stop();
    }, { passive: true });
    node.addEventListener('touchend', stop);
    node.addEventListener('touchcancel', stop);
    // On phones a simple tap opens the menu too
    node.addEventListener('click', (e) => {
        if (e.target.closest('button, img, .view-once-pill') || !matchMedia('(hover: none)').matches) return;
        openMenu(key, e.clientX, e.clientY);
    });
    node.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        openMenu(key, e.clientX, e.clientY);
    });
}

document.addEventListener('pointerdown', (e) => {
    if (!e.target.closest('.msg-menu')) closeMenu();
});
messagesContainer.addEventListener('scroll', closeMenu);

function deleteForMe(key) {
    $(`msg-${key}`)?.remove();
}

function deleteForEveryone(key) {
    update(ref(db, `messages/${currentChatId}/${key}`), { deleted: true }).catch(showError);
}

function showError(error) {
    console.error(error);
    alert("Firebase error: " + error.message);
}

$('leave-btn').addEventListener('click', () => window.location.reload());