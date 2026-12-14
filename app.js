import { initializeApp } from "https://www.gstatic.com/firebasejs/10.8.1/firebase-app.js";
import { getDatabase, ref, push, set, update, remove, onValue, onChildAdded, onChildChanged, serverTimestamp }
    from "https://www.gstatic.com/firebasejs/10.8.1/firebase-database.js";
import firebaseConfig from './firebase.js';

const app = initializeApp(firebaseConfig);
const db = getDatabase(app);

const LIFETIME = 60000; // 60 sec baad message database se delete
const myId = Math.random().toString(36).slice(2) + Date.now().toString(36);

let currentUser = "";
let currentChatId = "";
let replyToMessage = null;
let serverOffset = 0;
const localMessages = {};

const $ = (id) => document.getElementById(id);
const setupScreen = $('setup-screen');
const chatScreen = $('chat-screen');
const usernameInput = $('username');
const chatIdInput = $('chat-id-input');
const messagesContainer = $('messages-container');
const messageInput = $('message-input');

onValue(ref(db, '.info/serverTimeOffset'), (s) => { serverOffset = s.val() || 0; });

// ----- Setup screen -----
$('generate-id-btn').addEventListener('click', () => {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ123456789';
    chatIdInput.value = Array.from({ length: 8 },
        () => chars[Math.floor(Math.random() * chars.length)]).join('');
});

$('join-btn').addEventListener('click', () => {
    const name = usernameInput.value.trim();
    const room = chatIdInput.value.trim().toUpperCase();
    if (!name || !room) return alert("Details bhariye!");
    if (!/^[A-Z0-9_-]+$/.test(room)) return alert("Chat ID mein sirf letters, numbers, - aur _ use karein.");

    currentUser = name;
    currentChatId = room;
    setupScreen.classList.add('hidden');
    chatScreen.classList.remove('hidden');
    $('display-chat-id').textContent = room;
    listenMessages();
});

// ----- Send -----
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

    if (localMessages[key]) {
        localMessages[key] = data;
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

    const time = new Date(data.createdAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    const arrow = el('button', 'msg-arrow', '⌄');
    arrow.setAttribute('aria-label', 'Message options');
    arrow.onclick = () => {
        const r = arrow.getBoundingClientRect();
        openMenu(key, r.left, r.bottom);
    };

    msg.append(el('p', '', data.text), el('span', 'msg-time', time), arrow);
    addLongPress(msg, key);
    addSwipe(msg, key);
    messagesContainer.append(msg);
    addReadMore(msg);
    messagesContainer.scrollTop = messagesContainer.scrollHeight;
}

// ----- Read more -----
function addReadMore(msg) {
    const text = msg.querySelector(':scope > p');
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
    replyToMessage = { user: m.user, text: m.text };
    $('reply-text').textContent = `${m.user}: ${m.text}`;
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
    add('Copy', () => navigator.clipboard.writeText(m.text).catch(console.error));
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
        if (e.target.closest('button') || !matchMedia('(hover: none)').matches) return;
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

// ----- Setup screen -----
const generateIdBtn = $('generate-id-btn');

// Jaise hi Secret Chat ID box mein kuch type ho, Generate button hide ho jaye
chatIdInput.addEventListener('input', () => {
    const hasText = chatIdInput.value.trim().length > 0;
    generateIdBtn.classList.toggle('hidden', hasText);
});

generateIdBtn.addEventListener('click', () => {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ123456789';
    chatIdInput.value = Array.from({ length: 8 },
        () => chars[Math.floor(Math.random() * chars.length)]).join('');
    
    // ID generate hone ke baad bhi Generate button hide ho jaye aur sirf Join Chat dikhe
    generateIdBtn.classList.add('hidden');
});