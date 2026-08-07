#!/usr/bin/env node
// Generate narration audio with Fish Audio TTS.
//
//   node scripts/fish-tts.mjs --text "Hello world" --out out.mp3
//   node scripts/fish-tts.mjs --file production-script-5min.md --out narration.mp3
//
// Reads FISH_API_KEY from the environment or from a .env file at the repo root.

import { readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { FishAudioClient, FishAudioError, FishAudioTimeoutError } from "fish-audio";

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

const text = args.get("file")
  ? await readFile(args.get("file"), "utf8")
  : args.get("text");

if (!text) {
  console.error("Nothing to speak. Pass --text \"...\" or --file <path>.");
  process.exit(1);
}

const out = args.get("out") ?? "narration.mp3";

// Fall back to the voice saved by scripts/fish-clone-voice.mjs.
let voice = args.get("voice");
if (!voice && existsSync(".fish-voice.json")) {
  voice = JSON.parse(await readFile(".fish-voice.json", "utf8")).id;
}

const client = new FishAudioClient({ apiKey: process.env.FISH_API_KEY });

try {
  const stream = await client.textToSpeech.convert(
    {
      text,
      format: "mp3",
      ...(voice ? { reference_id: voice } : {}),
      ...(args.get("speed") ? { prosody: { speed: Number(args.get("speed")) } } : {}),
    },
    args.get("model") ?? "s2-pro",
  );

  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  await writeFile(out, Buffer.concat(chunks));

  console.log(`Wrote ${out} (${(Buffer.concat(chunks).length / 1024).toFixed(1)} KB)`);
} catch (err) {
  if (err instanceof FishAudioTimeoutError) {
    console.error("Fish Audio request timed out.");
  } else if (err instanceof FishAudioError) {
    // The client throws a generic FishAudioError for most statuses, so branch on the code.
    if (err.statusCode === 401) console.error("Fish Audio rejected the API key (401).");
    else if (err.statusCode === 402 || err.statusCode === 429) {
      console.error(`Out of credit or rate limited (${err.statusCode}).`);
    } else console.error(`Fish Audio error ${err.statusCode}:`, err.body);
  } else {
    console.error("Could not reach api.fish.audio:", err.message);
  }
  process.exit(1);
}
