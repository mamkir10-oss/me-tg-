
const TelegramBot = require("node-telegram-bot-api");

const TOKEN = process.env.BOT_TOKEN;

if (!TOKEN) {
  throw new Error("Не найдена переменная BOT_TOKEN в Railway");
}

const bot = new TelegramBot(TOKEN, { polling: true });

const users = new Map();
const states = new Map();
const messages = new Map();

let messageCounter = 1;

const menu = {
  reply_markup: {
    keyboard: [
      ["✉️ Отправить сообщение"],
      ["🔗 Моя ссылка"],
      ["⚠️ Сообщить о проблеме"]
    ],
    resize_keyboard: true
  }
};

// Сохраняем пользователей, которые запускали бота
function saveUser(user) {
  if (user.username) {
    users.set(user.username.toLowerCase(), user.id);
  }
}

// Команда /start
bot.onText(/\/start(?:\s+(.*))?/, async (msg, match) => {
  const id = msg.from.id;
  const payload = match[1];

  saveUser(msg.from);

  if (payload && payload.startsWith("to_")) {
    const receiverId = Number(payload.slice(3));

    if (!receiverId || receiverId === id) {
      return bot.sendMessage(
        id,
        "Нельзя отправить сообщение самому себе.",
        menu
      );
    }

    states.set(id, {
      mode: "writing",
      receiver: receiverId
    });

    return bot.sendMessage(
      id,
      "Привет! 👋\nНапиши анонимное сообщение другу.",
      menu
    );
  }

  states.delete(id);

  return bot.sendMessage(
    id,
    "Привет! 👋\nДобро пожаловать в анонимный бот!",
    menu
  );
});

// Нажатия на кнопки и сообщения
bot.on("message", async (msg) => {
  if (!msg.text || msg.text.startsWith("/start")) return;

  const id = msg.from.id;
  const text = msg.text.trim();

  saveUser(msg.from);

  // Моя ссылка
  if (text === "🔗 Моя ссылка") {
    states.delete(id);

    try {
      const me = await bot.getMe();
      const link = `https://t.me/${me.username}?start=to_${id}`;

      return bot.sendMessage(
        id,
        `Твоя личная ссылка:\n${link}\n\nОтправь её другу, чтобы он мог написать тебе анонимно.`,
        menu
      );
    } catch (error) {
      console.error(error);
      return bot.sendMessage(id, "Не удалось создать ссылку.", menu);
    }
  }

  // Сообщить о проблеме
  if (text === "⚠️ Сообщить о проблеме") {
    states.delete(id);

    return bot.sendMessage(
      id,
      "Если возникла проблема, напиши владельцу бота:\n@S1nvj\nhttps://t.me/S1nvj",
      menu
    );
  }

  // Отправить сообщение
  if (text === "✉️ Отправить сообщение") {
    states.set(id, { mode: "username" });

    return bot.sendMessage(
      id,
      "Напиши username друга (например @username).\n\nИли перейди по личной ссылке друга — бот предложит написать ему сообщение.",
      menu
    );
  }

  const state = states.get(id);

  // Поиск друга по username
  if (state && state.mode === "username") {
    const username = text.replace("@", "").toLowerCase();
    const receiverId = users.get(username);

    if (!receiverId) {
      return bot.sendMessage(
        id,
        "Не нашёл этого пользователя 😕\n\nДруг должен хотя бы один раз запустить бота. Попробуй ещё раз или используй его личную ссылку.",
        menu
      );
    }

    if (receiverId === id) {
      return bot.sendMessage(id, "Нельзя написать самому себе.", menu);
    }

    states.set(id, {
      mode: "writing",
      receiver: receiverId
    });

    return bot.sendMessage(
      id,
      "Теперь напиши сообщение. Оно будет отправлено анонимно.",
      menu
    );
  }

  // Отправка анонимного сообщения
  if (state && state.mode === "writing") {
    const receiverId = state.receiver;

    try {
      const currentMessageId = messageCounter++;

      messages.set(currentMessageId, {
        sender: id,
        receiver: receiverId
      });

      await bot.sendMessage(
        receiverId,
        `💌 Тебе пришло анонимное сообщение:\n\n${text}`,
        {
          reply_markup: {
            inline_keyboard: [[
              {
                text: "↩️ Ответить",
                callback_data: `reply_${currentMessageId}`
              }
            ]]
          }
        }
      );

      states.delete(id);

      return bot.sendMessage(
        id,
        "✅ Сообщение отправлено!",
        menu
      );
    } catch (error) {
      console.error(error);

      return bot.sendMessage(
        id,
        "Не удалось отправить сообщение. Возможно, друг ещё не запускал бота.",
        menu
      );
    }
  }

  // Не повторяем обычные сообщения
  return bot.sendMessage(
    id,
    "Выбери действие в меню 👇",
    menu
  );
});

// Ответ на анонимное сообщение
bot.on("callback_query", async (query) => {
  const id = query.from.id;
  const data = query.data;

  if (!data || !data.startsWith("reply_")) return;

  const originalId = Number(data.slice(6));
  const original = messages.get(originalId);

  await bot.answerCallbackQuery(query.id);

  if (!original || original.receiver !== id) {
    return bot.sendMessage(id, "Не удалось найти это сообщение.", menu);
  }

  states.set(id, {
    mode: "writing",
    receiver: original.sender
  });

  return bot.sendMessage(
    id,
    "Напиши ответ. Он будет отправлен собеседнику.",
    menu
  );
});

bot.on("polling_error", (error) => {
  console.error("Ошибка Telegram:", error.message);
});

console.log("Бот запущен!");
