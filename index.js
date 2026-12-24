const TOKEN = "ВСТАВЬ_ТОКЕН_БОТА";
const BOT_USERNAME = "Asdc123_bot";

const props = PropertiesService.getScriptProperties();

function setup() {
  let id = props.getProperty("SHEET_ID");

  if (!id) {
    const ss = SpreadsheetApp.create("Anonymous Telegram Bot");
    id = ss.getId();
    props.setProperty("SHEET_ID", id);
    ss.insertSheet("Users");
    ss.insertSheet("Messages");
    ss.deleteSheet(ss.getSheetByName("Лист1") || ss.getSheets()[0]);
  }

  const ss = SpreadsheetApp.openById(id);
  let users = ss.getSheetByName("Users");
  let messages = ss.getSheetByName("Messages");

  if (!users) users = ss.insertSheet("Users");
  if (!messages) messages = ss.insertSheet("Messages");

  if (users.getLastRow() === 0)
    users.appendRow(["Chat ID", "Username", "Name"]);

  if (messages.getLastRow() === 0)
    messages.appendRow(["Sender", "Recipient", "Text", "Date"]);

  Logger.log("Таблица: " + ss.getUrl());
}

function db() {
  return SpreadsheetApp.openById(props.getProperty("SHEET_ID"));
}

function doGet() {
  return ContentService.createTextOutput("Bot is working");
}

function doPost(e) {
  try {
    const update = JSON.parse(e.postData.contents);

    if (update.callback_query) {
      callback(update.callback_query);
      return ok();
    }

    if (update.message) {
      message(update.message);
    }
  } catch (err) {
    console.error(err);
  }

  return ok();
}

function ok() {
  return ContentService.createTextOutput("OK");
}

function telegram(method, data) {
  return UrlFetchApp.fetch(
    "https://api.telegram.org/bot" + TOKEN + "/" + method,
    {
      method: "post",
      contentType: "application/json",
      payload: JSON.stringify(data),
      muteHttpExceptions: true
    }
  );
}

function send(chat, text, keyboard) {
  const data = {
    chat_id: chat,
    text: text
  };

  if (keyboard) data.reply_markup = keyboard;

  telegram("sendMessage", data);
}

function mainKeyboard() {
  return {
    keyboard: [
      [" Написать по username"],
      [" Моя ссылка"],
      [" Раскрыть отправителя"]
    ],
    resize_keyboard: true
  };
}

function saveUser(m) {
  const sheet = db().getSheetByName("Users");
  const id = String(m.chat.id);
  const username = m.from.username || "";
  const name = m.from.first_name || "";

  const rows = sheet.getDataRange().getValues();

  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][0]) === id) {
      sheet.getRange(i + 1, 2, 1, 2)
        .setValues([[username, name]]);
      return;
    }
  }

  sheet.appendRow([id, username, name]);
}

function findUser(username) {
  const rows = db().getSheetByName("Users")
    .getDataRange().getValues();

  username = username.replace("@", "").toLowerCase();

  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][1]).toLowerCase() === username) {
      return String(rows[i][0]);
    }
  }

  return null;
}

function message(m) {
  const chat = String(m.chat.id);
  const text = m.text || "";

  saveUser(m);

  if (text.startsWith("/start")) {
    const payload = text.split(" ")[1];

    send(chat,
      "Привет! \n\nВыбери действие ниже.",
      mainKeyboard()
    );

    if (payload && payload !== chat) {
      props.setProperty("state_" + chat, "send:" + payload);
      send(chat, "Напиши сообщение другу.");
    }

    return;
  }

  if (text === " Написать по username") {
    props.setProperty("state_" + chat, "username");
    send(chat, "Введи username друга. Например: @username");
    return;
  }

  if (text === " Моя ссылка") {
    send(chat,
      "Твоя личная ссылка:\n\nhttps://t.me/" +
      BOT_USERNAME + "?start=" + chat,
      mainKeyboard()
    );
    return;
  }

  if (text === " Раскрыть отправителя") {
    send(chat, "Чтобы раскрыть отправителя, нажми кнопку под полученным сообщением.");
    return;
  }

  const state = props.getProperty("state_" + chat);

  if (state === "username") {
    const recipient = findUser(text.trim());

    if (!recipient) {
      send(chat,
        "Пользователь не найден.\n" +
        "Он должен сначала запустить бота через /start."
      );
      return;
    }

    if (recipient === chat) {
      send(chat, "Нельзя отправить сообщение самому себе.");
      return;
    }

    props.setProperty("state_" + chat, "send:" + recipient);
    send(chat, "Теперь напиши сообщение другу.");
    return;
  }

  if (state && state.startsWith("send:")) {
    const recipient = state.split(":")[1];
    deliver(chat, recipient, text);
    props.deleteProperty("state_" + chat);
    send(chat, " Анонимное сообщение отправлено!", mainKeyboard());
    return;
  }

  if (state && state.startsWith("reply:")) {
    const recipient = state.split(":")[1];
    deliver(chat, recipient, text);
    props.deleteProperty("state_" + chat);
    send(chat, " Ответ отправлен!", mainKeyboard());
    return;
  }

  send(chat,
    "Я получил твоё сообщение:\n\n" + text,
    mainKeyboard()
  );
}

function deliver(sender, recipient, text) {
  const sheet = db().getSheetByName("Messages");

  sheet.appendRow([
    sender,
    recipient,
    text,
    new Date()
  ]);

  const row = sheet.getLastRow();

  send(recipient,
    " Тебе пришло анонимное сообщение:\n\n" + text,
    {
      inline_keyboard: [
        [
          {
            text: " Ответить",
            callback_data: "reply:" + row
          }
        ],
        [
          {
            text: " Раскрыть отправителя",
            callback_data: "reveal:" + row
          }
        ]
      ]
    }
  );
}

function callback(q) {
  const chat = String(q.message.chat.id);
  const parts = q.data.split(":");
  const action = parts[0];
  const row = Number(parts[1]);

  const sheet = db().getSheetByName("Messages");
  const data = sheet.getRange(row, 1, 1, 4).getValues()[0];

  const sender = String(data[0]);
  const recipient = String(data[1]);

  if (recipient !== chat) {
    telegram("answerCallbackQuery", {
      callback_query_id: q.id,
      text: "Это сообщение не для тебя."
    });
    return;
  }

  if (action === "reply") {
    props.setProperty("state_" + chat, "reply:" + sender);
    send(chat, "Напиши ответ.");
  }

  if (action === "reveal") {
    const key = "reveal_" + chat;
    const last = Number(props.getProperty(key) || 0);
    const now = Date.now();
    const cooldown = 3 * 60 * 60 * 1000;

    if (now - last < cooldown) {
      const minutes = Math.ceil((cooldown - (now - last)) / 60000);
      send(chat, "Повторное раскрытие будет доступно через " +
        minutes + " мин.");
      return;
    }

    const users = db().getSheetByName("Users")
      .getDataRange().getValues();

    let name = "Неизвестный пользователь";

    for (let i = 1; i < users.length; i++) {
      if (String(users[i][0]) === sender) {
        name = users[i][2] || name;
        if (users[i][1]) name += " (@" + users[i][1] + ")";
        break;
      }
    }

    props.setProperty(key, String(now));
    send(chat, "Отправитель этого сообщения:\n" + name);
  }

  telegram("answerCallbackQuery", {
    callback_query_id: q.id
  });
}

function setWebhook() {
  const url = ScriptApp.getService().getUrl();

  const result = telegram("setWebhook", {
    url: url
  });

  Logger.log(result.getContentText());
}

function checkWebhook() {
  const result = telegram("getWebhookInfo", {});
  Logger.log(result.getContentText());
}
