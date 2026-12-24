const TelegramBot = require("node-telegram-bot-api");
const Database = require("better-sqlite3");

const TOKEN = process.env.BOT_TOKEN;

if (!TOKEN) {
  throw new Error("Не найден BOT_TOKEN в Railway Variables");
}

const bot = new TelegramBot(TOKEN, { polling: true });
const db = new Database("/data/bot.db");

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT,
  name TEXT
);

CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sender TEXT,
  recipient TEXT,
  text TEXT,
  date INTEGER
);

CREATE TABLE IF NOT EXISTS reveals (
  user_id TEXT PRIMARY KEY,
  last_reveal INTEGER
);
`);

const mainKeyboard = {
  reply_markup: {
    keyboard: [
      [" Написать по username"],
      [" Моя ссылка"]
    ],
    resize_keyboard: true
  }
};

function saveUser(user) {
  db.prepare(`
    INSERT INTO users (id, username, name)
    VALUES (?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
    username=excluded.username,
    name=excluded.name
  `).run(
    String(user.id),
    user.username || "",
    user.first_name || ""
  );
}

function findUser(username) {
  return db.prepare(
    "SELECT id FROM users WHERE lower(username)=lower(?)"
  ).get(username.replace("@", ""));
}

function send(chat, text, options = {}) {
  bot.sendMessage(chat, text, options).catch(console.error);
}

function deliver(sender, recipient, text) {
  const result = db.prepare(`
    INSERT INTO messages (sender, recipient, text, date)
    VALUES (?, ?, ?, ?)
  `).run(sender, recipient, text, Date.now());

  send(recipient,
    " Тебе пришло анонимное сообщение:\n\n" + text,
    {
      reply_markup: {
        inline_keyboard: [
          [{ text: " Ответить", callback_data: "reply:" + result.lastInsertRowid }],
          [{ text: " Раскрыть отправителя", callback_data: "reveal:" + result.lastInsertRowid }]
        ]
      }
    }
  );
}

const states = new Map();

bot.onText(/\/start(?:\s+(.+))?/, (msg, match) => {
  const chat = String(msg.chat.id);
  const payload = match[1];

  saveUser(msg.from);

  send(chat,
    "Привет! \n\nДобро пожаловать в анонимный бот.",
    mainKeyboard
  );

  if (payload && payload !== chat) {
    states.set(chat, { type: "send", recipient: payload });
    send(chat, "Напиши анонимное сообщение.");
  }
});

bot.on("message", msg => {
  if (!msg.text || msg.text.startsWith("/start")) return;

  const chat = String(msg.chat.id);
  saveUser(msg.from);

  const text = msg.text;
  const state = states.get(chat);

  if (text === " Написать по username") {
    states.set(chat, { type: "username" });
    return send(chat, "Введи username получателя, например @username.");
  }

  if (text === " Моя ссылка") {
    return send(chat,
      "Твоя личная ссылка:\nhttps://t.me/" +
      bot.options.username + "?start=" + chat
    );
  }

  if (state?.type === "username") {
    const recipient = findUser(text);

    if (!recipient) {
      return send(chat,
        "Пользователь не найден. Он должен сначала запустить бота."
      );
    }

    if (recipient.id === chat) {
      return send(chat, "Нельзя отправить сообщение самому себе.");
    }

    states.set(chat, { type: "send", recipient: recipient.id });
    return send(chat, "Теперь напиши сообщение.");
  }

  if (state?.type === "send" || state?.type === "reply") {
    deliver(chat, state.recipient, text);
    states.delete(chat);
    return send(chat, " Сообщение отправлено!", mainKeyboard);
  }

  send(chat, "Выбери действие в меню.", mainKeyboard);
});

bot.on("callback_query", query => {
  const chat = String(query.message.chat.id);
  const [action, id] = query.data.split(":");

  const message = db.prepare(
    "SELECT * FROM messages WHERE id=?"
  ).get(id);

  if (!message || message.recipient !== chat) {
    return bot.answerCallbackQuery(query.id, {
      text: "Сообщение недоступно."
    });
  }

  if (action === "reply") {
    states.set(chat, { type: "reply", recipient: message.sender });
    send(chat, "Напиши ответ.");
  }

  if (action === "reveal") {
    const now = Date.now();
    const previous = db.prepare(
      "SELECT last_reveal FROM reveals WHERE user_id=?"
    ).get(chat);

    const cooldown = 3 * 60 * 60 * 1000;

    if (previous && now - previous.last_reveal < cooldown) {
      const minutes = Math.ceil(
        (cooldown - (now - previous.last_reveal)) / 60000
      );
      send(chat, "Повторное раскрытие доступно через " + minutes + " мин.");
    } else {
      db.prepare(`
        INSERT INTO reveals (user_id, last_reveal)
        VALUES (?, ?)
        ON CONFLICT(user_id) DO UPDATE SET last_reveal=excluded.last_reveal
      `).run(chat, now);

      const user = db.prepare(
        "SELECT * FROM users WHERE id=?"
      ).get(message.sender);

      send(chat,
        " Отправитель: " +
        (user?.name || "Неизвестен") +
        (user?.username ? " (@" + user.username + ")" : "")
      );
    }
  }

  bot.answerCallbackQuery(query.id);
});

console.log("Telegram bot started!");
