import { initializeApp } from "https://www.gstatic.com/firebasejs/10.8.1/firebase-app.js";
import { getDatabase, ref, push, set, update, remove, onValue, onChildAdded, onChildChanged, serverTimestamp }
    from "https://www.gstatic.com/firebasejs/10.8.1/firebase-database.js";
import firebaseConfig from './firebase.js';

const app = initializeApp(firebaseConfig);
const db = getDatabase(app);

const LIFETIME = 60000; // 
const myId = Math.random().toString(36).slice(2) + Date.now().toString(36);

let currentUser = "";
let currentChatId = "";
let replyToMessage = null;
let serverOffset = 0;
let pendingPhotoData = null;
let isViewOnce = false;
let activeViewOnceKey = null;
const localMessages = {};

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

onValue(ref(db, '.info/serverTimeOffset'), (s) => { serverOffset = s.val() || 0; });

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
    listenMessages();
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
    messageInput.value = '';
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

// ----- Send Text -----
function sendMessage() {
    const text = messageInput.value.trim();
    if (!text) return;

    const reply = replyToMessage;
    messageInput.value = '';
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

$('send-btn').addEventListener('click', sendMessage);
messageInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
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

function handleMessage(snap) {
    const key = snap.key;
    const data = snap.val();
    const msgRef = ref(db, `messages/${currentChatId}/${key}`);

    // Kisi ne delete kiya: sabki screen se hatao
    if (data.deleted) {
        delete localMessages[key];
        $(`msg-${key}`)?.remove();
        setTimeout(() => remove(msgRef).catch(showError), 5000);
        return;
    }

    // View-Once photo open hone par sabki screen par "Opened" update karo
    if (localMessages[key]) {
        const wasOpened = localMessages[key].opened;
        localMessages[key] = data;
        if (!wasOpened && data.opened) {
            const pill = $(`msg-${key}`)?.querySelector('.view-once-pill');
            if (pill) {
                pill.classList.add('opened');
                pill.innerHTML = '<span class="vo-badge">1</span> Opened';
                pill.onclick = null;
            }
        }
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
}

// textContent use kiya hai taaki koi message mein HTML/script na chala sake
function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
}

function renderMessage(data, key) {
    const isMine = data.uid === myId;
    const msg = el('div', `message ${isMine ? 'mine' : 'other'}`);
    msg.id = `msg-${key}`;

    if (!isMine) msg.append(el('strong', '', data.user));

    if (data.replyTo) {
        const box = el('div', 'reply-content');
        box.append(el('small', '', '↳ ' + data.replyTo.user), el('p', '', data.replyTo.text));
        msg.append(box);
    }

    // Photo rendering (Normal vs View Once)
    if (data.image) {
        if (data.viewOnce) {
            const pill = el('div', `view-once-pill ${data.opened ? 'opened' : ''}`);
            pill.innerHTML = data.opened
                ? '<span class="vo-badge">1</span> Opened'
                : '<span class="vo-badge">1</span> Photo';

            if (!data.opened) {
                pill.onclick = () => {
                    if (isMine) return alert("View Once photo sirf receiver khol sakta hai.");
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

    const time = new Date(data.createdAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    const arrow = el('button', 'msg-arrow', '⌄');
    arrow.setAttribute('aria-label', 'Message options');
    arrow.onclick = () => {
        const r = arrow.getBoundingClientRect();
        openMenu(key, r.left, r.bottom);
    };

    // View Once photo ka caption bahar bubble mein nahi dikhega (sirf open karne par dikhega)
    const showCaptionInBubble = data.text && !(data.image && data.viewOnce);
    if (showCaptionInBubble) msg.append(el('p', '', data.text));

    msg.append(el('span', 'msg-time', time), arrow);

    addLongPress(msg, key);
    addSwipe(msg, key);
    messagesContainer.append(msg);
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

    // View Once close hote hi image aur caption dono Firebase se delete + "Opened" mark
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
        text.classList.remove('clamp'); // chhota message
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

// ----- Reply / Delete -----
function setReply(key) {
    const m = localMessages[key];
    if (!m) return;
    const preview = (m.image && m.viewOnce) ? '📷 Photo' : (m.text || (m.image ? '📷 Photo' : ''));
    replyToMessage = { user: m.user, text: preview };
    $('reply-text').textContent = `${m.user}: ${preview}`;
    $('reply-bar').classList.remove('hidden');
    messageInput.focus();
}

function cancelReply() {
    replyToMessage = null;
    $('reply-bar').classList.add('hidden');
}
$('cancel-reply').addEventListener('click', cancelReply);

// ----- WhatsApp jaisa menu -----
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
    add('Delete for me', () => deleteForMe(key), 'danger');
    if (m.uid === myId) add('Delete for everyone', () => deleteForEveryone(key), 'danger');

    document.body.append(menu);
    // Menu chat box ke andar hi rahe; neeche jagah na ho to upar khule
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
    // Phone par simple tap se bhi menu khule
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
    $(`msg-${key}`)?.remove(); // localMessages mein rehta hai, isliye dobara nahi aayega
}

function deleteForEveryone(key) {
    update(ref(db, `messages/${currentChatId}/${key}`), { deleted: true }).catch(showError);
}

function showError(error) {
    console.error(error);
    alert("Firebase error: " + error.message);
}

$('leave-btn').addEventListener('click', () => window.location.reload());