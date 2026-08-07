#!/usr/bin/env node
// Clone your voice with Fish Audio, then reuse it for narration.
//
//   node scripts/fish-clone-voice.mjs --samples my-voice.wav --title "My Voice"
//   node scripts/fish-clone-voice.mjs --samples a.wav,b.wav --title "My Voice" --test "Hello there"
//   node scripts/fish-clone-voice.mjs --list
//
// On success it prints the voice id and writes it to .fish-voice.json, so
// scripts/fish-tts.mjs can pick it up automatically.

import { readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { basename } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { FishAudioClient, FishAudioError } from "fish-audio";

const args = new Map();
for (let i = 2; i < process.argv.length; i += 2) {
  args.set(process.argv[i].replace(/^--/, ""), process.argv[i + 1]);
}

if (!process.env.FISH_API_KEY && existsSync(".env")) {
  const match = (await readFile(".env", "utf8")).match(/^FISH_API_KEY=(.*)$/m);
  if (match) process.env.FISH_API_KEY = match[1].trim();
}
if (!process.env.FISH_API_KEY) {
  console.error("FISH_API_KEY is not set. Add it to .env or export it.");
  process.exit(1);
}

const client = new FishAudioClient({ apiKey: process.env.FISH_API_KEY });

try {
  if (args.has("list")) {
    const { items = [] } = await client.voices.search({ self: true });
    if (!items.length) console.log("No voice models yet.");
    for (const v of items) console.log(`${v._id ?? v.id}  ${v.state.padEnd(8)}  ${v.title}`);
    process.exit(0);
  }

  const samplePaths = (args.get("samples") ?? "").split(",").filter(Boolean);
  if (!samplePaths.length) {
    console.error("Pass --samples <file.wav>[,<file2.wav>] with a recording of your voice.");
    process.exit(1);
  }

  const voices = await Promise.all(
    samplePaths.map(async (p) => new File([await readFile(p)], basename(p))),
  );

  const voice = await client.voices.ivc.create({
    title: args.get("title") ?? "My Voice",
    voices,
    description: args.get("description") ?? "Cloned for narration",
    visibility: "private",
  });

  const id = voice._id ?? voice.id;
  console.log(`Created voice ${id} (state: ${voice.state})`);

  // A model is only usable as a reference_id once training finishes.
  let state = voice.state;
  for (let i = 0; state !== "trained" && state !== "failed" && i < 60; i++) {
    await sleep(5000);
    state = (await client.voices.get(id)).state;
    process.stdout.write(`\r  training... (${state})   `);
  }
  console.log();

  if (state !== "trained") {
    console.error(`Voice did not finish training (state: ${state}).`);
    process.exit(1);
  }

  await writeFile(".fish-voice.json", JSON.stringify({ id, title: args.get("title") ?? "My Voice" }, null, 2) + "\n");
  console.log(`Voice ready. Saved id to .fish-voice.json`);
  console.log(`Use it with: node scripts/fish-tts.mjs --text "..." --voice ${id}`);

  if (args.get("test")) {
    const stream = await client.textToSpeech.convert({ text: args.get("test"), reference_id: id, format: "mp3" });
    const chunks = [];
    for await (const chunk of stream) chunks.push(chunk);
    await writeFile("voice-test.mp3", Buffer.concat(chunks));
    console.log("Wrote voice-test.mp3");
  }
} catch (err) {
  if (err instanceof FishAudioError) {
    if (err.statusCode === 401) console.error("Fish Audio rejected the API key (401).");
    else console.error(`Fish Audio error ${err.statusCode}:`, err.body);
  } else {
    console.error("Could not reach api.fish.audio:", err.message);
  }
  process.exit(1);
}
