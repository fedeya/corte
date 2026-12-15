#!/usr/bin/env bun
import * as BunCrypto from "@effect/platform-bun/BunCrypto"
import * as BunRuntime from "@effect/platform-bun/BunRuntime"
import * as BunServices from "@effect/platform-bun/BunServices"
import * as FetchHttpClient from "effect/http/FetchHttpClient"
import * as Effect from "effect/Effect"
import * as Logger from "effect/Logger"
import * as CliOutput from "effect/cli/CliOutput"
import * as Command from "effect/cli/Command"
import * as Speech from "@corte/speech/Speech"
import { doctor } from "./commands/doctor.ts"
import { benchmark } from "./commands/benchmark.ts"
import { generate } from "./commands/generate.ts"
import { formatter, presenter } from "./terminal/answer.ts"
import { Json } from "./terminal/report.ts"
import { RasterDevice } from "./flags.ts"
import { frame } from "./commands/frame.ts"
import { inspect } from "./commands/inspect.ts"
import { motion } from "./commands/motion.ts"
import { snapshot } from "./commands/snapshot.ts"
import { find } from "./commands/find.ts"
import { timeline } from "./commands/timeline.ts"
import { check } from "./commands/check.ts"
import { strip } from "./commands/strip.ts"
import { render } from "./commands/render.ts"
import { captions } from "./commands/captions.ts"
import { listen } from "./commands/listen.ts"
import { rhythm } from "./commands/rhythm.ts"
import { preview } from "./commands/preview.ts"
import { install } from "./commands/install.ts"
import { newProject } from "./commands/new.ts"
import { docs } from "./commands/docs.ts"
// The version npm has corte at, which Changesets writes into its manifest.
import corte from "../../corte/package.json" with { type: "json" }

const cli = Command.make("corte").pipe(
  Command.withDescription("Make, check and render films written in TypeScript with Effect UI"),
  // Flat, so a command is one word to type; grouped by what it's for where --help lists them.
  Command.withSubcommands([
    { group: "Look at a film", commands: [frame, strip, inspect, motion, timeline, listen, rhythm, find] },
    { group: "Check it", commands: [check, snapshot, benchmark] },
    { group: "Deliver it", commands: [render, captions, preview] },
    { group: "Set up", commands: [newProject, generate, install, doctor] },
    { group: "Read the API", commands: [docs] },
  ]),
  Command.withGlobalFlags([Json, RasterDevice]),
  Command.run({ version: corte.version }),
  // A view failure also reaches the Effect logger. Keep it off the answer channel.
  Effect.provideService(Logger.LogToStderr, true),
  Effect.provideServiceEffect(CliOutput.Presenter, presenter),
  // Errors as a card at a terminal.
  Effect.provideServiceEffect(CliOutput.Formatter, formatter),
  // Only `corte listen` needs the transcriber. The film casts its own voices.
  Effect.provide(Speech.transcriber),
  Effect.provide([BunServices.layer, BunCrypto.layerDigest, FetchHttpClient.layer]),
)

BunRuntime.runMain(cli)
