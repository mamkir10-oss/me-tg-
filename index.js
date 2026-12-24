const TelegramBot = require("node-telegram-bot-api");
const { Pool } = require("pg");

const bot = new TelegramBot(process.env.BOT_TOKEN, {
  polling: false
});

const db = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false }
});

async function init() {
  await db.query(`
    CREATE TABLE IF NOT EXISTS users (
      id BIGINT PRIMARY KEY,
      username TEXT
    )
  `);

  await db.query(`
    CREATE TABLE IF NOT EXISTS messages (
      id SERIAL PRIMARY KEY,
      sender BIGINT,
      receiver BIGINT,
      text TEXT,
      created_at TIMESTAMP DEFAULT NOW()
    )
  `);

  await db.query(`
    CREATE TABLE IF NOT EXISTS states (
      user_id BIGINT PRIMARY KEY,
      mode TEXT,
      receiver BIGINT
    )
  `);
}

async function saveUser(user) {
  await db.query(
    `INSERT INTO users(id, username)
     VALUES($1, $2)
     ON CONFLICT(id)
     DO UPDATE SET username = $2`,
    [user.id, user.username || null]
  );
}

async function setState(id, mode, receiver) {
  await db.query(
    `INSERT INTO states(user_id, mode, receiver)
     VALUES($1, $2, $3)
     ON CONFLICT(user_id)
     DO UPDATE SET mode = $2, receiver = $3`,
    [id, mode, receiver || null]
  );
}

async function getState(id) {
  const result = await db.query(
    "SELECT * FROM states WHERE user_id = $1",
    [id]
  );

  return result.rows[0] || null;
}

async function clearState(id) {
  await db.query("DELETE FROM states WHERE user_id = $1", [id]);
}

function menu() {
  return {
    reply_markup: {
      keyboard: [
        [" Отправить сообщение"],
        [" Моя ссылка"]
      ],
      resize_keyboard: true
    }
  };
}

bot.on("message", async (msg) => {
  try {
    if (!msg.from || !msg.text) return;

    const id = msg.from.id;
    const text = msg.text.trim();

    await saveUser(msg.from);

    // Старт и личная ссылка
    if (text.startsWith("/start")) {
      const parts = text.split(" ");
      const payload = parts[1] || "";

      if (payload.startsWith("to_")) {
        const receiver = Number(payload.substring(3));

        if (Number.isSafeInteger(receiver) && receiver > 0 && receiver !== id) {
          await setState(id, "writing", receiver);

          return bot.sendMessage(
            id,
            "Привет!  Напиши сообщение другу"
          );
        }
      }

      await clearState(id);

      return bot.sendMessage(
        id,
        "Привет!  Напиши сообщение другу",
        menu()
      );
    }

    // Кнопка отправки
    if (text === " Отправить сообщение") {
      await setState(id, "username", null);

      return bot.sendMessage(
        id,
        "Напиши username друга, например @username"
      );
    }

    // Личная ссылка
    if (text === " Моя ссылка") {
      const me = await bot.getMe();

      return bot.sendMessage(
        id,
        "Твоя личная ссылка:\nhttps://t.me/" +
        me.username +
        "?start=to_" +
        id,
        menu()
      );
    }

    const state = await getState(id);

    // Поиск друга по username
    if (state && state.mode === "username") {
      const username = text.replace("@", "").toLowerCase();

      const result = await db.query(
        "SELECT id FROM users WHERE LOWER(username) = $1",
        [username]
      );

      if (result.rows.length === 0) {
        return bot.sendMessage(
          id,
          "Не нашёл этого пользователя. Друг должен сначала открыть бота и нажать /start. Проверь username и попробуй снова."
        );
      }

      const receiver = Number(result.rows[0].id);

      if (receiver === id) {
        return bot.sendMessage(id, "Нельзя отправить сообщение самому себе.");
      }

      await setState(id, "writing", receiver);

      return bot.sendMessage(
        id,
        "Нашёл друга!  Теперь напиши сообщение."
      );
    }

    // Отправка анонимного сообщения
    if (state && state.mode === "writing" && state.receiver) {
      await db.query(
        "INSERT INTO messages(sender, receiver, text) VALUES($1, $2, $3)",
        [id, state.receiver, text]
      );

      await bot.sendMessage(
        state.receiver,
        " Тебе пришло анонимное сообщение:\n\n" + text
      );

      await clearState(id);

      return bot.sendMessage(
        id,
        " Сообщение отправлено!\n\nТы написал:\n" + text,
        menu()
      );
    }

    // Повтор обычного сообщения
    return bot.sendMessage(id, text, menu());

  } catch (error) {
    console.error("Ошибка:", error);

    bot.sendMessage(
      msg.chat.id,
      "Произошла ошибка. Попробуй ещё раз."
    );
  }
});

// Запуск
async function start() {
  await bot.deleteWebHook();
  await init();
  await bot.startPolling();

  console.log("Бот успешно запущен!");
}

start().catch(console.error);
