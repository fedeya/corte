import { run } from "@corte/core/internal/render-worker"
import { layer, layerGpu } from "./index.ts"

run((gpu) => (gpu ? layerGpu : layer))
