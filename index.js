const TelegramBot = require("node-telegram-bot-api");
const { Pool } = require("pg");

const bot = new TelegramBot(process.env.BOT_TOKEN, {
  polling: false
});

const db = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false }
});

// ===== БАЗА ДАННЫХ =====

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
      sender BIGINT NOT NULL,
      receiver BIGINT NOT NULL,
      text TEXT NOT NULL,
      reply_to INTEGER,
      created_at TIMESTAMP DEFAULT NOW()
    )
  `);

  await db.query(`
    CREATE TABLE IF NOT EXISTS states (
      user_id BIGINT PRIMARY KEY,
      mode TEXT,
      receiver BIGINT,
      reply_to INTEGER
    )
  `);

  await db.query(`
    CREATE TABLE IF NOT EXISTS reveal_cooldowns (
      user_id BIGINT PRIMARY KEY,
      last_revealed_at TIMESTAMP DEFAULT NOW()
    )
  `);
}

// ===== ПОЛЬЗОВАТЕЛИ =====

async function saveUser(user) {
  await db.query(
    `INSERT INTO users(id, username)
     VALUES($1, $2)
     ON CONFLICT(id)
     DO UPDATE SET username = EXCLUDED.username`,
    [user.id, user.username || null]
  );
}

async function setState(id, mode, receiver = null, replyTo = null) {
  await db.query(
    `INSERT INTO states(user_id, mode, receiver, reply_to)
     VALUES($1, $2, $3, $4)
     ON CONFLICT(user_id)
     DO UPDATE SET mode = $2, receiver = $3, reply_to = $4`,
    [id, mode, receiver, replyTo]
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
  await db.query(
    "DELETE FROM states WHERE user_id = $1",
    [id]
  );
}

// ===== МЕНЮ =====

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

// ===== ОТПРАВКА СООБЩЕНИЯ =====

async function sendAnonymous(sender, receiver, text, replyTo = null) {
  const saved = await db.query(
    `INSERT INTO messages(sender, receiver, text, reply_to)
     VALUES($1, $2, $3, $4)
     RETURNING id`,
    [sender, receiver, text, replyTo]
  );

  const messageId = saved.rows[0].id;

  await bot.sendMessage(
    receiver,
    " Тебе пришло анонимное сообщение:\n\n" + text,
    {
      reply_markup: {
        inline_keyboard: [
          [
            {
              text: " Ответить",
              callback_data: "reply_" + messageId
            }
          ],
          [
            {
              text: " Раскрыть отправителя",
              callback_data: "reveal_" + messageId
            }
          ]
        ]
      }
    }
  );
}

// ===== ОБРАБОТКА СООБЩЕНИЙ =====

bot.on("message", async (msg) => {
  try {
    if (!msg.from || !msg.text) return;

    const id = String(msg.from.id);
    const text = msg.text.trim();

    await saveUser(msg.from);

    // START

    if (text.startsWith("/start")) {
      const payload = text.split(" ")[1] || "";

      if (payload.startsWith("to_")) {
        const receiver = payload.substring(3);

        if (/^\d+$/.test(receiver) && receiver !== id) {
          const user = await db.query(
            "SELECT id FROM users WHERE id = $1",
            [receiver]
          );

          if (user.rows.length === 0) {
            return bot.sendMessage(
              id,
              "Этот пользователь ещё не запускал бота.",
              menu()
            );
          }

          await setState(id, "writing", receiver);

          return bot.sendMessage(
            id,
            "Привет!  Напиши сообщение другу."
          );
        }
      }

      await clearState(id);

      return bot.sendMessage(
        id,
        "Привет!  Добро пожаловать в анонимный бот!",
        menu()
      );
    }

    // КНОПКА ОТПРАВКИ

    if (text === " Отправить сообщение") {
      await setState(id, "username");

      return bot.sendMessage(
        id,
        "Напиши username друга, например @username"
      );
    }

    // ЛИЧНАЯ ССЫЛКА

    if (text === " Моя ссылка") {
      const me = await bot.getMe();

      return bot.sendMessage(
        id,
        " Твоя личная ссылка:\n\nhttps://t.me/" +
        me.username + "?start=to_" + id,
        menu()
      );
    }

    const state = await getState(id);

    // ПОИСК ПО USERNAME

    if (state && state.mode === "username") {
      const username = text.replace(/^@/, "").toLowerCase();

      if (!/^[a-z0-9_]{5,32}$/.test(username)) {
        return bot.sendMessage(
          id,
          "Проверь username и попробуй снова."
        );
      }

      const result = await db.query(
        "SELECT id FROM users WHERE LOWER(username) = $1",
        [username]
      );

      if (result.rows.length === 0) {
        return bot.sendMessage(
          id,
          "Пользователь не найден.\nДруг должен сначала открыть бота и нажать /start."
        );
      }

      const receiver = String(result.rows[0].id);

      if (receiver === id) {
        return bot.sendMessage(
          id,
          "Нельзя отправить сообщение самому себе."
        );
      }

      await setState(id, "writing", receiver);

      return bot.sendMessage(
        id,
        "Нашёл друга!  Теперь напиши сообщение."
      );
    }

    // ОТПРАВКА ИЛИ ОТВЕТ

    if (state && state.mode === "writing" && state.receiver) {
      const receiver = String(state.receiver);

      if (receiver === id) {
        await clearState(id);
        return bot.sendMessage(id, "Нельзя написать самому себе.", menu());
      }

      await sendAnonymous(
        id,
        receiver,
        text,
        state.reply_to
      );

      await clearState(id);

      return bot.sendMessage(
        id,
        " Сообщение отправлено!",
        menu()
      );
    }

    // ОБЫЧНЫЙ ТЕКСТ

    return bot.sendMessage(id, text, menu());

  } catch (error) {
    console.error("Ошибка сообщения:", error);

    bot.sendMessage(
      msg.chat.id,
      "Не удалось выполнить действие. Попробуй ещё раз."
    ).catch(console.error);
  }
});

// ===== КНОПКИ ОТВЕТА И РАСКРЫТИЯ =====

bot.on("callback_query", async (query) => {
  const id = String(query.from.id);

  try {
    await saveUser(query.from);

    const data = query.data || "";

    // ОТВЕТ

    if (data.startsWith("reply_")) {
      const messageId = Number(data.substring(6));

      if (!Number.isInteger(messageId)) {
        return bot.answerCallbackQuery(query.id, {
          text: "Неверное сообщение."
        });
      }

      const result = await db.query(
        "SELECT * FROM messages WHERE id = $1 AND receiver = $2",
        [messageId, id]
      );

      if (result.rows.length === 0) {
        return bot.answerCallbackQuery(query.id, {
          text: "Сообщение не найдено."
        });
      }

      const original = result.rows[0];

      await setState(
        id,
        "writing",
        String(original.sender),
        original.id
      );

      await bot.answerCallbackQuery(query.id);

      return bot.sendMessage(
        id,
        " Напиши ответ на это сообщение."
      );
    }

    // РАСКРЫТИЕ ОТПРАВИТЕЛЯ

    if (data.startsWith("reveal_")) {
      const messageId = Number(data.substring(7));

      if (!Number.isInteger(messageId)) {
        return bot.answerCallbackQuery(query.id, {
          text: "Неверное сообщение."
        });
      }

      const result = await db.query(
        `SELECT m.sender, u.username
         FROM messages m
         LEFT JOIN users u ON u.id = m.sender
         WHERE m.id = $1 AND m.receiver = $2`,
        [messageId, id]
      );

      if (result.rows.length === 0) {
        return bot.answerCallbackQuery(query.id, {
          text: "Сообщение не найдено."
        });
      }

      const cooldown = await db.query(
        `INSERT INTO reveal_cooldowns(user_id, last_revealed_at)
         VALUES($1, NOW())
         ON CONFLICT(user_id)
         DO UPDATE SET last_revealed_at = NOW()
         WHERE reveal_cooldowns.last_revealed_at
           <= NOW() - INTERVAL '3 hours'
         RETURNING user_id`,
        [id]
      );

      if (cooldown.rows.length === 0) {
        return bot.answerCallbackQuery(query.id, {
          text: "Можно раскрывать отправителя только раз в 3 часа."
        });
      }

      await bot.answerCallbackQuery(query.id, {
        text: "Отправитель раскрыт!"
      });

      const sender = result.rows[0];

      if (sender.username) {
        return bot.sendMessage(
          id,
          " Username отправителя: @" + sender.username
        );
      }

      return bot.sendMessage(
        id,
        "У отправителя нет публичного username."
      );
    }

    await bot.answerCallbackQuery(query.id);

  } catch (error) {
    console.error("Ошибка кнопки:", error);

    await bot.answerCallbackQuery(query.id, {
      text: "Произошла ошибка."
    }).catch(() => {});
  }
});

// ===== ЗАПУСК =====

async function start() {
  if (!process.env.BOT_TOKEN) {
    throw new Error("Нет BOT_TOKEN");
  }

  if (!process.env.DATABASE_URL) {
    throw new Error("Нет DATABASE_URL");
  }

  await init();
  await bot.deleteWebHook();
  await bot.startPolling();

  console.log("Бот успешно запущен!");
}

start().catch((error) => {
  console.error("Ошибка запуска:", error);
  process.exit(1);
});

process.on("SIGTERM", async () => {
  await bot.stopPolling();
  await db.end();
  process.exit(0);
});
