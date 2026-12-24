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
  await db.query("CREATE TABLE IF NOT EXISTS users (id BIGINT PRIMARY KEY, username TEXT)");
  await db.query("CREATE TABLE IF NOT EXISTS states (user_id BIGINT PRIMARY KEY, mode TEXT, receiver BIGINT)");
  await db.query("CREATE TABLE IF NOT EXISTS messages (id SERIAL PRIMARY KEY, sender BIGINT, receiver BIGINT, text TEXT, created_at TIMESTAMP DEFAULT NOW())");
}

async function saveUser(user) {
  await db.query(
    "INSERT INTO users(id, username) VALUES($1,$2) ON CONFLICT(id) DO UPDATE SET username=$2",
    [user.id, user.username || null]
  );
}

async function setState(id, mode, receiver) {
  await db.query(
    "INSERT INTO states(user_id,mode,receiver) VALUES($1,$2,$3) ON CONFLICT(user_id) DO UPDATE SET mode=$2, receiver=$3",
    [id, mode, receiver || null]
  );
}

async function getState(id) {
  const r = await db.query(
    "SELECT * FROM states WHERE user_id=$1",
    [id]
  );
  return r.rows[0] || null;
}

async function clearState(id) {
  await db.query("DELETE FROM states WHERE user_id=$1", [id]);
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

bot.on("message", async function(msg) {
  if (!msg.from || !msg.text) return;

  const id = msg.from.id;
  const text = msg.text.trim();

  try {
    await saveUser(msg.from);

    if (text === "/cancel") {
      await clearState(id);
      return bot.sendMessage(id, "Действие отменено.", menu());
    }

    if (text.startsWith("/start")) {
      const payload = text.split(" ")[1] || "";

      if (payload.startsWith("to_")) {
        const receiver = Number(payload.substring(3));

        if (!Number.isSafeInteger(receiver) || receiver <= 0 || receiver === id) {
          return bot.sendMessage(id, "Эта ссылка недействительна.", menu());
        }

        await setState(id, "writing", receiver);
        return bot.sendMessage(id, "Привет!  Напиши сообщение другу\n\nДля отмены напиши /cancel");
      }

      await clearState(id);
      return bot.sendMessage(id, "Привет!  Напиши сообщение другу", menu());
    }

    if (text === " Моя ссылка") {
      const me = await bot.getMe();
      const link = "https://t.me/" + me.username + "?start=to_" + id;

      return bot.sendMessage(id, "Твоя личная ссылка:\n" + link, menu());
    }

    if (text === " Отправить сообщение") {
      await setState(id, "username", null);
      return bot.sendMessage(id, "Напиши username друга, например @username\n\nДля отмены напиши /cancel");
    }

    const state = await getState(id);

    if (state && state.mode === "username") {
      const username = text.replace(/^@/, "").toLowerCase();

      if (!/^[a-z0-9_]{5,32}$/.test(username)) {
        return bot.sendMessage(id, "Неправильный username. Попробуй ещё раз.");
      }

      const result = await db.query(
        "SELECT id FROM users WHERE LOWER(username)=$1",
        [username]
      );

      if (!result.rows.length) {
        return bot.sendMessage(id, "Пользователь не найден. Друг должен сначала открыть бота и нажать /start.");
      }

      const receiver = Number(result.rows[0].id);

      if (receiver === id) {
        return bot.sendMessage(id, "Нельзя отправить сообщение самому себе.");
      }

      await setState(id, "writing", receiver);
      return bot.sendMessage(id, "Друг найден!  Теперь напиши сообщение.");
    }

    if (state && state.mode === "writing" && state.receiver) {
      await bot.sendMessage(
        state.receiver,
        " Тебе пришло анонимное сообщение:\n\n" + text
      );

      await db.query(
        "INSERT INTO messages(sender,receiver,text) VALUES($1,$2,$3)",
        [id, state.receiver, text]
      );

      await clearState(id);

      return bot.sendMessage(
        id,
        " Сообщение отправлено!\n\nТы написал:\n" + text,
        menu()
      );
    }

    return bot.sendMessage(id, "Ты написал:\n" + text, menu());

  } catch (error) {
    console.error("MESSAGE ERROR:", error.message);
    return bot.sendMessage(id, "Ошибка: " + error.message);
  }
});

bot.on("polling_error", function(error) {
  console.error("POLLING ERROR:", error.message);
});

async function start() {
  if (!process.env.BOT_TOKEN || !process.env.DATABASE_URL) {
    throw new Error("Не заданы BOT_TOKEN или DATABASE_URL");
  }

  await init();
  await bot.deleteWebHook();
  await bot.startPolling();

  console.log("BOT STARTED");
}

start().catch(function(error) {
  console.error("START ERROR:", error);
  process.exit(1);
});
