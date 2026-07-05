require('dotenv').config();
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const TelegramBot = require('node-telegram-bot-api').TelegramBot;
const path = require('path');
const fs = require('fs');

const { verifyInitData } = require('./telegram-auth');
const db = require('./db');

const BOT_TOKEN = process.env.BOT_TOKEN;
const APP_URL = (process.env.APP_URL || '').trim().replace(/\/+$/, ''); // публичный https-адрес твоего сервера
const PORT = process.env.PORT || 3000;
const ADMIN_SECRET = process.env.ADMIN_SECRET || '';
const DATA_FILE_PATH = path.join(process.env.DATA_DIR || __dirname, 'data.json');

if (!BOT_TOKEN) {
  console.error('Не задан BOT_TOKEN в .env');
  process.exit(1);
}

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const server = http.createServer(app);
const io = new Server(server);

// ---------- Telegram-бот ----------
const bot = new TelegramBot(BOT_TOKEN, { polling: true });

bot.onText(/\/start(?:\s+(.+))?/, (msg, match) => {
  const chatId = msg.chat.id;
  const startParam = match[1]; // код кампании, если пришли по инвайт-ссылке

  if (startParam) {
    const campaign = db.joinCampaign(startParam.trim().toUpperCase(), msg.from.id, msg.from.first_name);
    if (!campaign) {
      bot.sendMessage(chatId, 'Кампания с таким кодом не найдена. Проверь код или ссылку у своего ДМа.');
      return;
    }
    const url = `${APP_URL}/?campaign=${campaign.code}`;
    bot.sendMessage(chatId, `Ты присоединился к кампании «${campaign.name}». Открой свой лист персонажа:`, {
      reply_markup: { inline_keyboard: [[{ text: '📜 Открыть лист персонажа', web_app: { url } }]] }
    });
    return;
  }

  bot.sendMessage(chatId,
    'Привет! Я помогу вести листы персонажей D&D 5e прямо в Telegram.\n\n' +
    '• Если ты Мастер — создай кампанию: /newcampaign Название кампании\n' +
    '• Если ты игрок — попроси у Мастера код или ссылку-приглашение'
  );
});

bot.onText(/\/newcampaign(?:\s+(.+))?/, (msg, match) => {
  const chatId = msg.chat.id;
  const name = match[1] ? match[1].trim() : '';

  if (!name) {
    bot.sendMessage(chatId, 'Напиши название кампании после команды, например:\n/newcampaign Подземелья и драконы');
    return;
  }

  const campaign = db.createCampaign(msg.from.id, name);
  const url = `${APP_URL}/?campaign=${campaign.code}`;

  bot.getMe().then((me) => {
    const invite = `https://t.me/${me.username}?start=${campaign.code}`;
    bot.sendMessage(chatId,
      `Кампания «${name}» создана!\n\n` +
      `Код кампании: ${campaign.code}\n` +
      `Ссылка для игроков: ${invite}\n\n` +
      `Отправь эту ссылку игрокам — каждый, кто перейдёт по ней, получит свой пустой лист персонажа.`,
      { reply_markup: { inline_keyboard: [[{ text: '🛡 Открыть панель Мастера', web_app: { url } }]] } }
    );
  }).catch((err) => {
    console.error('Ошибка в /newcampaign:', err.message);
    bot.sendMessage(chatId, `Что-то пошло не так при создании кампании: ${err.message}\n\nПроверь переменную APP_URL на хостинге — возможно, там лишний пробел или перенос строки.`);
  });
});

bot.onText(/\/join(?:\s+(.+))?/, (msg, match) => {
  const chatId = msg.chat.id;
  const raw = match[1] ? match[1].trim() : '';

  if (!raw) {
    bot.sendMessage(chatId, 'Напиши код кампании после команды, например:\n/join AB12CD');
    return;
  }

  const code = raw.toUpperCase();
  const campaign = db.joinCampaign(code, msg.from.id, msg.from.first_name);
  if (!campaign) {
    bot.sendMessage(chatId, 'Кампания с таким кодом не найдена.');
    return;
  }
  const url = `${APP_URL}/?campaign=${campaign.code}`;
  bot.sendMessage(chatId, `Ты присоединился к кампании «${campaign.name}».`, {
    reply_markup: { inline_keyboard: [[{ text: '📜 Открыть лист персонажа', web_app: { url } }]] }
  });
});

// ---------- Экспорт/импорт данных прямо через бота ----------
bot.onText(/\/export(?:\s+(.+))?/, (msg, match) => {
  const chatId = msg.chat.id;
  const secret = match[1] ? match[1].trim() : '';

  if (!ADMIN_SECRET) {
    bot.sendMessage(chatId, 'На сервере не задан ADMIN_SECRET — сначала добавь эту переменную окружения на хостинге.');
    return;
  }
  if (secret !== ADMIN_SECRET) {
    bot.sendMessage(chatId, 'Использование: /export ТВОЙ_ADMIN_SECRET');
    return;
  }
  if (!fs.existsSync(DATA_FILE_PATH)) {
    bot.sendMessage(chatId, 'Файл с данными пока пуст — ещё ни одной кампании не создано.');
    return;
  }
  bot.sendDocument(chatId, DATA_FILE_PATH, { caption: 'Резервная копия всех кампаний и персонажей' });
});

bot.on('document', (msg) => {
  const caption = msg.caption || '';
  const match = caption.match(/^\/import\s+(.+)$/);
  if (!match) return; // это не команда импорта — просто игнорируем присланный файл

  const chatId = msg.chat.id;
  const secret = match[1].trim();

  if (!ADMIN_SECRET || secret !== ADMIN_SECRET) {
    bot.sendMessage(chatId, 'Неверный пароль. Прикрепи файл data.json с подписью:\n/import ТВОЙ_ADMIN_SECRET');
    return;
  }

  bot.downloadFile(msg.document.file_id, require('os').tmpdir()).then((filePath) => {
    try {
      const content = fs.readFileSync(filePath, 'utf-8');
      JSON.parse(content); // проверка, что это валидный JSON
      fs.writeFileSync(DATA_FILE_PATH, content);
      bot.sendMessage(chatId, '✅ Данные импортированы, все кампании и персонажи заменены присланным файлом.');
    } catch (e) {
      bot.sendMessage(chatId, 'Ошибка: файл не похож на корректный data.json.');
    }
  });
});

// ---------- Экспорт/импорт данных через браузер (для переноса между хостингами) ----------
function checkAdminSecret(req, res) {
  if (!ADMIN_SECRET) {
    res.status(500).json({ error: 'ADMIN_SECRET не задан на сервере — добавь переменную окружения ADMIN_SECRET' });
    return false;
  }
  if (req.query.secret !== ADMIN_SECRET) {
    res.status(403).json({ error: 'Неверный пароль' });
    return false;
  }
  return true;
}

app.get('/api/admin/export', (req, res) => {
  if (!checkAdminSecret(req, res)) return;
  res.download(DATA_FILE_PATH, 'data.json');
});

app.post('/api/admin/import', (req, res) => {
  if (!checkAdminSecret(req, res)) return;
  if (!req.body || typeof req.body !== 'object') {
    return res.status(400).json({ error: 'Файл не похож на корректный JSON' });
  }
  fs.writeFileSync(DATA_FILE_PATH, JSON.stringify(req.body, null, 2));
  res.json({ ok: true });
});

// ---------- API для мини-приложения ----------

function auth(req, res, next) {
  const initData = req.header('X-Telegram-Init-Data');
  const user = verifyInitData(initData, BOT_TOKEN);
  if (!user) return res.status(401).json({ error: 'invalid_init_data' });
  req.tgUser = user;
  next();
}

// Получить состояние: кампания + персонаж(и), доступные пользователю
app.get('/api/state', auth, (req, res) => {
  const code = String(req.query.campaign || '').toUpperCase();
  const campaign = db.getCampaign(code);
  if (!campaign) return res.status(404).json({ error: 'campaign_not_found' });

  const isDM = campaign.dmId === req.tgUser.id;

  if (isDM) {
    return res.json({
      role: 'dm',
      campaign: { code: campaign.code, name: campaign.name },
      characters: Object.entries(campaign.characters).map(([userId, sheet]) => ({ userId, sheet }))
    });
  }

  if (!campaign.characters[req.tgUser.id]) {
    db.joinCampaign(code, req.tgUser.id, req.tgUser.first_name);
  }
  const fresh = db.getCampaign(code);
  return res.json({
    role: 'player',
    campaign: { code: fresh.code, name: fresh.name },
    characters: [{ userId: req.tgUser.id, sheet: fresh.characters[req.tgUser.id] }]
  });
});

// Обновить одно поле листа персонажа
app.patch('/api/character/:userId', auth, (req, res) => {
  const code = String(req.query.campaign || '').toUpperCase();
  const targetUserId = req.params.userId;
  const { field, value } = req.body;

  const campaign = db.getCampaign(code);
  if (!campaign) return res.status(404).json({ error: 'campaign_not_found' });

  const isDM = campaign.dmId === req.tgUser.id;
  const isOwner = String(req.tgUser.id) === String(targetUserId);
  if (!isDM && !isOwner) return res.status(403).json({ error: 'forbidden' });

  const updated = db.updateCharacterField(code, targetUserId, field, value);
  if (!updated) return res.status(404).json({ error: 'character_not_found' });

  io.to(code).emit('character-updated', { userId: targetUserId, field, value });
  res.json({ ok: true });
});

// ---------- WebSocket ----------
io.on('connection', (socket) => {
  socket.on('join-room', ({ campaign }) => {
    if (campaign) socket.join(String(campaign).toUpperCase());
  });
});

server.listen(PORT, () => {
  console.log(`Сервер запущен на порту ${PORT}`);
});
