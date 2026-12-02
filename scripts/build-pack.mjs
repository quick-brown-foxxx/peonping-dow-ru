#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

// Постоянные значения и вспомогательные функции.
const categories = new Set([
  "session.start",
  "task.acknowledge",
  "task.complete",
  "task.error",
  "input.required",
  "resource.limit",
  "user.spam",
]);
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

// Общие категории используют один файл записи; входной выбор передаётся явно.
// Хеш различает варианты озвучки с одинаковым исходным ID игры.
function build(selectionFile, mediaDirectory, outputDirectory) {
  const selection = JSON.parse(fs.readFileSync(selectionFile, "utf8"));
  assert(
    typeof selection.pack_name === "string" &&
      /^[a-z0-9][a-z0-9_-]{0,63}$/.test(selection.pack_name),
    "Некорректное имя набора.",
  );
  assert(
    typeof selection.display_name === "string" &&
      selection.display_name.trim() &&
      selection.display_name.length <= 128,
    "Некорректное отображаемое имя.",
  );
  assert(
    typeof selection.language === "string" &&
      /^[a-z]{2,3}(-[A-Z][a-z]{3})?(-[A-Z]{2})?$/.test(selection.language),
    "Некорректный код языка.",
  );
  assert(
    Array.isArray(selection.events) && selection.events.length > 0,
    "Нужен список событий.",
  );
  assert.equal(
    new Set(selection.events.map((event) => event.key)).size,
    selection.events.length,
    "Категории не должны повторяться.",
  );
  assert(Array.isArray(selection.clips), "Нужен список записей.");
  const clips = new Map(selection.clips.map((clip) => [clip.source_id, clip]));
  assert.equal(
    clips.size,
    selection.clips.length,
    "ID исходных записей не должны повторяться.",
  );
  assert(
    !fs.existsSync(outputDirectory),
    "Выходная папка уже существует; выберите новую папку.",
  );
  const manifest = {
    cesp_version: "1.0",
    name: selection.pack_name,
    display_name: selection.display_name,
    version: "0.1.0",
    language: selection.language,
    categories: {},
  };
  const audioFiles = new Map();
  for (const event of selection.events) {
    assert(categories.has(event.key), "Неизвестная категория CESP.");
    assert.equal(typeof event.enabled, "boolean");
    assert(Array.isArray(event.phrases));
    assert.equal(
      new Set(event.phrases).size,
      event.phrases.length,
      "В категории повторяется запись.",
    );
    if (!event.enabled) continue;
    assert(
      event.phrases.length > 0,
      "Во включённой категории должна быть хотя бы одна запись.",
    );
    manifest.categories[event.key] = {
      sounds: event.phrases.map((id) => {
        assert(
          typeof id === "string" &&
            /^(?:\d+|[a-f0-9]{64})$/.test(id) &&
            clips.has(id),
          "Неизвестный ID записи.",
        );
        const clip = clips.get(id);
        assert(
          typeof clip.id === "string" && /^[a-f0-9]{64}$/.test(clip.id),
          "Некорректный ID аудио.",
        );
        assert(
          typeof clip.sha256 === "string" && /^[a-f0-9]{64}$/.test(clip.sha256),
          "Некорректная контрольная сумма.",
        );
        assert(
          typeof clip.text === "string" &&
            clip.text.trim() &&
            clip.text.length <= 256,
          "Некорректная подпись записи.",
        );
        if (!audioFiles.has(id)) {
          const bytes = fs.readFileSync(
            path.join(mediaDirectory, clip.id + ".mp3"),
          );
          assert(
            bytes.length > 0 && bytes.length <= 1000000,
            "MP3 должен занимать не более 1 МБ.",
          );
          assert(
            bytes.subarray(0, 3).toString() === "ID3" ||
              (bytes[0] === 255 && (bytes[1] & 224) === 224),
            "Некорректный заголовок MP3.",
          );
          assert.equal(
            sha256(bytes),
            clip.sha256,
            "Контрольная сумма исходного аудио не совпадает.",
          );
          audioFiles.set(id, bytes);
        }
        return {
          file: "sounds/" + id + ".mp3",
          label: clip.text,
          sha256: clip.sha256,
        };
      }),
    };
  }
  assert(audioFiles.size > 0, "Нет выбранных аудиозаписей.");
  const serialized = JSON.stringify(manifest, null, 2) + "\n";
  const totalBytes =
    [...audioFiles.values()].reduce((sum, bytes) => sum + bytes.length, 0) +
    Buffer.byteLength(serialized);
  assert(totalBytes <= 50000000, "Размер набора превышает 50 МБ.");
  fs.mkdirSync(path.join(outputDirectory, "sounds"), { recursive: true });
  for (const [id, bytes] of audioFiles)
    fs.writeFileSync(path.join(outputDirectory, "sounds", id + ".mp3"), bytes);
  fs.writeFileSync(path.join(outputDirectory, "openpeon.json"), serialized);
  console.log(
    "Набор собран. Аудиозаписей: " +
      audioFiles.size +
      ". Размер: " +
      totalBytes +
      " байт.",
  );
}

// Интерфейс командной строки: без установки, операций Git и изменений настроек компьютера.
if (process.argv.includes("--help") || process.argv.includes("-h")) {
  console.log(
    "Использование: node scripts/build-pack.mjs SELECTION_JSON MEDIA_DIRECTORY OUTPUT_DIRECTORY",
  );
  console.log(
    "Входной JSON содержит pack_name, display_name, language, events и clips.",
  );
  console.log(
    "Событие: key, enabled, phrases — список source_id. Запись: source_id, id, text, sha256. source_id — числовой ID игры или 64-значный хеш записи.",
  );
} else {
  try {
    assert.equal(
      process.argv.length,
      5,
      "Укажите JSON выбора, папку MP3 и новую выходную папку.",
    );
    build(...process.argv.slice(2).map((value) => path.resolve(value)));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
