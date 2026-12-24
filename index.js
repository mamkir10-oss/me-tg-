const TelegramBot = require("node-telegram-bot-api");
const { Pool } = require("pg");

const bot = new TelegramBot(process.env.BOT_TOKEN, {
  polling: false
});

const db = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false }
});

// ========================
// БАЗА ДАННЫХ
// ========================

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
    ALTER TABLE messages
    ADD COLUMN IF NOT EXISTS reply_to INTEGER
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
    ALTER TABLE states
    ADD COLUMN IF NOT EXISTS reply_to INTEGER
  `);

  await db.query(`
    CREATE TABLE IF NOT EXISTS reveal_cooldowns (
      user_id BIGINT PRIMARY KEY,
      last_revealed_at TIMESTAMP DEFAULT NOW()
    )
  `);
}

async function saveUser(user) {
  await db.query(`
    INSERT INTO users(id, username)
    VALUES($1, $2)
    ON CONFLICT(id)
    DO UPDATE SET username = EXCLUDED.username
  `, [user.id, user.username || null]);
}

async function setState(id, mode, receiver = null, replyTo = null) {
  await db.query(`
    INSERT INTO states(user_id, mode, receiver, reply_to)
    VALUES($1, $2, $3, $4)
    ON CONFLICT(user_id)
    DO UPDATE SET
      mode = EXCLUDED.mode,
      receiver = EXCLUDED.receiver,
      reply_to = EXCLUDED.reply_to
  `, [id, mode, receiver, replyTo]);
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

// ========================
// МЕНЮ
// ========================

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

// ========================
// ПОЛУЧЕНИЕ СООБЩЕНИЙ
// ========================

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
              "Этот пользователь ещё не запускал бота."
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
        "Привет!  Выбери действие в меню.",
        menu()
      );
    }

    // ОТПРАВИТЬ СООБЩЕНИЕ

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
        " Твоя личная ссылка:\n\n" +
        "https://t.me/" + me.username +
        "?start=to_" + id,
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
          "Неправильный username. Попробуй ещё раз."
        );
      }

      const result = await db.query(
        `SELECT id FROM users
         WHERE LOWER(username) = $1`,
        [username]
      );

      if (result.rows.length === 0) {
        return bot.sendMessage(
          id,
          "Не нашёл пользователя.\n\nДруг должен сначала открыть бота и нажать /start."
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
        "Нашёл друга! \n\nТеперь напиши сообщение."
      );
    }

    // ОТПРАВКА И ОТВЕТЫ

    if (state && state.mode === "writing" && state.receiver) {
      const receiver = String(state.receiver);

      if (receiver === id) {
        await clearState(id);
        return bot.sendMessage(id, "Нельзя написать самому себе.", menu());
      }

      const replyTo = state.reply_to || null;

      const sent = await bot.sendMessage(
        receiver,
        " Тебе пришло анонимное сообщение:\n\n" + text,
        {
          reply_markup: {
            inline_keyboard: [
              [
                {
                  text: " Ответить",
                  callback_data: "reply_" + "TEMP"
                }
              ],
              [
                {
                  text: " Раскрыть отправителя",
                  callback_data: "reveal_" + "TEMP"
                }
              ]
            ]
          }
        }
      );

      const saved = await db.query(
        `INSERT INTO messages(sender, receiver, text, reply_to)
         VALUES($1, $2, $3, $4)
         RETURNING id`,
        [id, receiver, text, replyTo]
      );

      const messageId = saved.rows[0].id;

      // Обновляем кнопки с настоящим ID сообщения

      await bot.editMessageReplyMarkup(
        {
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
        },
        {
          chat_id: receiver,
          message_id: sent.message_id
        }
      );

      await clearState(id);

      return bot.sendMessage(
        id,
        " Сообщение отправлено!\n\nТы написал:\n" + text,
        menu()
      );
    }

    // ОБЫЧНОЕ СООБЩЕНИЕ

    return bot.sendMessage(id, text, menu());

  } catch (error) {
    console.error("Ошибка сообщения:", error);

    bot.sendMessage(
      msg.chat.id,
      "Произошла ошибка. Попробуй ещё раз."
    ).catch(console.error);
  }
});

// ========================
// КНОПКИ ОТВЕТОВ И РАСКРЫТИЯ
// ========================

bot.on("callback_query", async (query) => {
  const id = String(query.from.id);

  try {
    await saveUser(query.from);

    const data = query.data || "";

    // ОТВЕТ

    if (data.startsWith("reply_")) {
      const messageId = data.substring(6);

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
        " Напиши ответ на анонимное сообщение."
      );
    }

    // РАСКРЫТИЕ ОТПРАВИТЕЛЯ

    if (data.startsWith("reveal_")) {
      const messageId = data.substring(7);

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

      const sender = result.rows[0];

      const cooldown = await db.query(`
        INSERT INTO reveal_cooldowns(user_id, last_revealed_at)
        VALUES($1, NOW())
        ON CONFLICT(user_id)
        DO UPDATE SET last_revealed_at = NOW()
        WHERE reveal_cooldowns.last_revealed_at
          <= NOW() - INTERVAL '3 hours'
        RETURNING user_id
      `, [id]);

      if (cooldown.rows.length === 0) {
        return bot.answerCallbackQuery(query.id, {
          text: "Раскрытие доступно только раз в 3 часа."
        });
      }

      await bot.answerCallbackQuery(query.id, {
        text: "Отправитель раскрыт!"
      });

      if (sender.username) {
        return bot.sendMessage(
          id,
          " Отправитель:\n@" + sender.username
        );
      }

      return bot.sendMessage(
        id,
        " Отправитель не указал username в Telegram."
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

// ========================
// ЗАПУСК
// ========================

async function start() {
  if (!process.env.BOT_TOKEN) {
    throw new Error("Не указан BOT_TOKEN");
  }

  if (!process.env.DATABASE_URL) {
    throw new Error("Не указан DATABASE_URL");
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
