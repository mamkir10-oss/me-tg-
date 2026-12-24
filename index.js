const TelegramBot = require("node-telegram-bot-api");

const bot = new TelegramBot(process.env.BOT_TOKEN, {
  polling: true
});

// Временное хранение в памяти
const users = new Map();
const states = new Map();
const messages = new Map();

let nextMessageId = 1;

function menu() {
  return {
    reply_markup: {
      keyboard: [
        ["🔗 Моя ссылка"]
      ],
      resize_keyboard: true
    }
  };
}

// СТАРТ
bot.on("message", async (msg) => {
  try {
    if (!msg.from || !msg.text) return;

    const id = String(msg.from.id);
    const text = msg.text.trim();

    users.set(id, {
      username: msg.from.username || null
    });

    if (text.startsWith("/start")) {
      const payload = text.split(" ")[1];

      if (payload && payload.startsWith("to_")) {
        const receiver = payload.substring(3);

        if (receiver === id) {
          return bot.sendMessage(id, "Нельзя написать самому себе.");
        }

        states.set(id, {
          mode: "writing",
          receiver: receiver
        });

        return bot.sendMessage(
          id,
          "Привет! 👋 Напиши анонимное сообщение."
        );
      }

      return bot.sendMessage(
        id,
        "Привет! 👋\n\nПолучи свою ссылку и отправляй её друзьям.",
        menu()
      );
    }
// КНОПКА ОТПРАВКИ
if (text === "✉️ Отправить сообщение") {
  states.set(id, {
    mode: "username"
  });

  return bot.sendMessage(
    id,
    "👤 Напиши username друга:\n\nНапример: @username"
  );
}
    // МОЯ ССЫЛКА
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
    const state = states.get(id);
    if (state && state.mode === "username") {
  const username = text.replace(/^@/, "").toLowerCase();

  const found = [...users.entries()].find(
    ([userId, user]) =>
      user.username &&
      user.username.toLowerCase() === username
  );

  if (!found) {
    return bot.sendMessage(
      id,
      "Не нашёл пользователя. Он должен сначала запустить бота."
    );
  }

  if (found[0] === id) {
    return bot.sendMessage(id, "Нельзя написать самому себе.");
  }

  states.set(id, {
    mode: "writing",
    receiver: found[0]
  });

  return bot.sendMessage(
    id,
    "✅ Пользователь найден! Теперь напиши сообщение."
  );
}  
    // ОТПРАВКА ИЛИ ОТВЕТ
    if (state && state.mode === "writing") {
      const receiver = state.receiver;

      if (receiver === id) {
        states.delete(id);
        return bot.sendMessage(id, "Нельзя написать самому себе.");
      }

      const messageId = nextMessageId++;

      messages.set(messageId, {
        sender: id,
        receiver: receiver,
        text: text
      });

      await bot.sendMessage(
        receiver,
        "✉️ Новое анонимное сообщение:\n\n" + text,
        {
          reply_markup: {
            inline_keyboard: [
              [{
                text: "↩️ Ответить",
                callback_data: "reply_" + messageId
              }]
            ]
          }
        }
      );

      states.delete(id);

      return bot.sendMessage(
        id,
        "✅ Сообщение отправлено!",
        menu()
      );
    }

    return bot.sendMessage(id, text, menu());

  } catch (error) {
    console.error(error);
    bot.sendMessage(msg.chat.id, "Ошибка отправки.");
  }
});

// ОТВЕТЫ
bot.on("callback_query", async (query) => {
  try {
    const id = String(query.from.id);
    const data = query.data || "";

    if (data.startsWith("reply_")) {
      const messageId = Number(data.substring(6));
      const original = messages.get(messageId);

      if (!original || original.receiver !== id) {
        return bot.answerCallbackQuery(query.id, {
          text: "Сообщение не найдено."
        });
      }

      states.set(id, {
        mode: "writing",
        receiver: original.sender
      });

      await bot.answerCallbackQuery(query.id);

      return bot.sendMessage(
        id,
        "↩️ Напиши свой ответ. Он будет отправлен анонимно."
      );
    }

    await bot.answerCallbackQuery(query.id);

  } catch (error) {
    console.error(error);
    await bot.answerCallbackQuery(query.id).catch(() => {});
  }
});

console.log("Бот запускается...");
