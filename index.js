const TelegramBot = require("node-telegram-bot-api");
const { Pool } = require("pg");

const bot = new TelegramBot(process.env.BOT_TOKEN, { polling: true });
const db = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false }
});

async function init() {
db.run(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY
  )
`);
      id BIGINT PRIMARY KEY,
      username TEXT,
      created_at TIMESTAMP DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS messages (
      id SERIAL PRIMARY KEY,
      sender BIGINT,
      receiver BIGINT,
      text TEXT,
      created_at TIMESTAMP DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS cooldowns (
      user_id BIGINT PRIMARY KEY,
      last_reveal TIMESTAMP
    );
  );
}

async function saveUser(user) {
  await db.query(
    INSERT INTO users(id,username) VALUES($1,$2)
     ON CONFLICT(id) DO UPDATE SET username=$2,
    [user.id, user.username || null]
  );
}

function menu() {
  return {
    reply_markup: {
      keyboard: [
        ["✉️ Отправить сообщение"],
        ["🔗 Моя ссылка"]
      ],
      resize_keyboard: true
    }
  };
}

bot.on("message", async msg => {
  try {
    const id = msg.from.id;
    const text = msg.text || "";
    await saveUser(msg.from);

    if (text.startsWith("/start")) {
      const target = text.split(" ")[1];
      if (target && target.startsWith("to_")) {
        const receiver = Number(target.slice(3));
        if (receiver !== id) {
          await db.query(
            "INSERT INTO users(id) VALUES($1) ON CONFLICT DO NOTHING",
            [receiver]
          );
          await db.query(
            "INSERT INTO messages(sender,receiver,text) VALUES($1,$2,$3)",
            [id, receiver, "Новый анонимный диалог"]
          );
          await bot.sendMessage(receiver, "Тебе написали анонимно!");
        }
      }
      return bot.sendMessage(id, "Добро пожаловать! 👋", menu());
    }

    if (text === "🔗 Моя ссылка") {
      const me = await bot.getMe();
      return bot.sendMessage(
        id,
        Твоя личная ссылка:\nhttps://t.me/${me.username}?start=to_${id}
      );
    }

    if (text === "✉️ Отправить сообщение") {
      return bot.sendMessage(id, "Отправь @username получателя.");
    }

  } catch (e) {
    console.error(e);
  }
});

init().then(() => console.log("Бот запущен"));
