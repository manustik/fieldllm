# fieldllm

![fieldllm — informes de campo para LLMs locales](docs/banner.svg)

**Informes de campo para LLMs locales.** Benchmarks colaborativos y basados en cargas de trabajo que responden: _¿este modelo realmente funciona bien en mi máquina?_

[English](README.md) · **Español**

[![CI](https://github.com/manustik/fieldllm/actions/workflows/ci.yml/badge.svg)](https://github.com/manustik/fieldllm/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/fieldllm?color=2354e6)](https://www.npmjs.com/package/fieldllm)
[![Web](https://img.shields.io/badge/site-manustik.github.io%2Ffieldllm-0c6b45)](https://manustik.github.io/fieldllm/)
[![Licencia del código: MIT](https://img.shields.io/badge/c%C3%B3digo-MIT-2354e6.svg)](LICENSE)
[![Licencia de datos: CC BY 4.0](https://img.shields.io/badge/datos-CC%20BY%204.0-2354e6.svg)](data/README.md)

[Web](https://manustik.github.io/fieldllm/) · [npm](https://www.npmjs.com/package/fieldllm) · [Metodología](https://manustik.github.io/fieldllm/methodology/) · [Contribuir](https://manustik.github.io/fieldllm/contribute/) · [Guía de contribución](CONTRIBUTING.md) · [Seguridad](SECURITY.md)

> **¿Primera vez aquí?** Ejecuta `fieldllm bench` en tu máquina y abre una pull request con `fieldllm submit <report.json>`: tu hardware se convierte en un dato de un conjunto abierto. No hace falta tocar código ni clonar el repositorio.

## ¿Por qué no otro leaderboard?

La mayoría de benchmarks de LLM locales dan una puntuación compuesta a partir de un prompt corto. Eso esconde lo importante:

- **El contexto largo es otra carga de trabajo.** RAG y los agentes de código envían miles de tokens antes de que el modelo responda. Ahí importan la velocidad de prefill y el tiempo hasta el primer token, justo donde el offload a CPU y las GPU pequeñas se hunden.
- **El runtime importa tanto como la GPU.** El mismo modelo en la misma tarjeta se comporta distinto en Ollama, llama.cpp server, LM Studio o vLLM. Los informes registran el runtime y su versión.

`fieldllm` mide dos perfiles de carga de trabajo, guarda los runs crudos con procedencia y muestra un veredicto por perfil en lugar de un único número:

| Perfil | Prompt | Salida | Responde |
| --- | --- | --- | --- |
| `short-chat` | ~256 tokens | hasta 128 tokens (3 runs) | ¿El chat del día a día se siente fluido? |
| `long-context` | ~8.192 tokens | hasta 64 tokens (1 run) | ¿Es viable RAG / agente de código con 8k de contexto, o el prefill colapsa? |

Cada informe registra **TTFT**, **prefill efectivo (tok/s)**, **decode (tok/s)**, tokens de prompt/salida, versión del runtime, metadatos del modelo, ajustes y todos los runs crudos. Los veredictos se derivan de las mediciones al mostrarlos; consulta la [metodología](https://manustik.github.io/fieldllm/methodology/) para umbrales, privacidad y limitaciones.

## Inicio rápido

Requisitos: Node.js 20+ y un runtime local compatible con OpenAI (Ollama, LM Studio, llama.cpp server, vLLM o cualquier servidor con `/v1/chat/completions` y `/v1/models`). Consulta [`docs/runtimes.es.md`](docs/runtimes.es.md) para recetas de configuración por runtime (ventana de contexto, URLs por defecto y errores comunes). La versión original está en [`docs/runtimes.md`](docs/runtimes.md).

```bash
npm install -g fieldllm
fieldllm detect
fieldllm bench
fieldllm submit <id>.json   # valida el informe y abre una PR usando GitHub CLI (gh)
```

> **Ollama y el perfil `long-context`:** el contexto por defecto de Ollama puede ser menor que 8k tokens y truncar el prompt. Súbelo antes de medir (por ejemplo arrancando Ollama con `OLLAMA_CONTEXT_LENGTH=8192`) y anótalo en `--notes`. `fieldllm bench` avisa cuando el runtime informa de muchos menos tokens de prompt que el objetivo, lo que suele indicar que el prompt fue truncado.

¿Solo CPU? Empieza por el perfil corto y un modelo pequeño:

```bash
ollama pull llama3.2:1b
fieldllm bench --profiles short-chat --repeats 1
```

### Opciones habituales

| Flag | Descripción |
| --- | --- |
| `--runtime <name>` | `ollama`, `lm-studio`, `llama-cpp`, `vllm`, `mlx`, `openai-compatible` |
| `--base-url <url>` | URL base compatible con OpenAI, p. ej. `http://127.0.0.1:11434/v1` |
| `--model <id>` | Id del modelo (por defecto, el único cargado) |
| `--profiles <list>` | `short-chat`, `long-context` o `all` (por defecto: ambos) |
| `--repeats <n>` | Sobrescribe las repeticiones por perfil |
| `--context-tokens <n>` | Sobrescribe el tamaño objetivo del prompt de `long-context` |
| `--reporter <handle>` | Handle opcional para incluir en el informe |
| `--notes <text>` | Nota libre opcional (máx. 2000 caracteres) |
| `--out <file\|dir\|->` | Ruta de salida (`-` imprime el JSON por stdout) |
| `--skip-warmup` | Omite la petición de calentamiento (no medida) |

Comandos de `submit`: `fieldllm submit <report.json> [--repo <owner/name>] [--dry-run]`.

## Diagnóstico

```bash
fieldllm doctor                    # diagnostica hardware, runtimes, modelos y ventana de contexto
fieldllm doctor --json             # informe legible por máquinas
fieldllm doctor --runtime llama-cpp --model llama3.2:3b
```

`doctor` comprueba el hardware, sondea los runtimes locales disponibles (o los indicados con `--runtime`/`--base-url`), lista los modelos cargados, consulta sus metadatos e intenta leer la ventana de contexto del runtime (`/props` de llama.cpp, `/api/ps` de Ollama o `OLLAMA_CONTEXT_LENGTH`, `/api/v0/models` de LM Studio y `/v1/models` cuando lo expone). Avisa si no hay runtime o modelo disponible o si la ventana de contexto parece pequeña para el prompt `long-context` de ~8k, propone recomendaciones prácticas y solo sale con código `0` cuando está listo para medir (`--json` imprime el mismo diagnóstico como datos estructurados).

## Comparar y barrer modelos

Compara informes locales lado a lado (veredicto por perfil, TTFT, prefill, decode, hardware, modelo y runtime):

```bash
fieldllm compare reports/*.json
fieldllm compare reports/ --markdown
fieldllm compare a.json b.json --json
fieldllm export data/reports --format csv --out reports.csv
fieldllm export data/reports --format jsonl > reports.jsonl
```

Evalúa varios modelos en un mismo runtime y genera un informe por modelo:

```bash
fieldllm sweep --models llama3.2:1b,llama3.2:3b --profiles short-chat --repeats 1 --out reports/
```

`sweep` calienta cada modelo una vez (salvo `--skip-warmup`), escribe `<id>.json` por modelo correcto en `--out <dir>` (por defecto el directorio actual), imprime una tabla comparativa al final y continúa si un modelo falla (sale con código 1 al terminar). Acepta las mismas opciones de runtime/perfil que `bench` (`--runtime`, `--base-url`, `--profiles`, `--repeats`, `--context-tokens`, `--reporter`, `--notes`, `--force`). `--skip-existing` omite los modelos que ya tienen un informe para ese runtime en `--out` (incluyéndolo en la comparación) y `--json` imprime un resumen de ejecución legible por máquinas en stdout. Cada sweep apunta a un único endpoint; usa `fieldllm compare` para comparar informes de runtimes distintos.

`compare` acepta archivos y/o directorios de informes; los informes de distintos runtimes se comparan bien porque cada fila conserva su versión de runtime. Usa `--filter <text>` para filtrar sin distinguir mayúsculas por dispositivo, modelo, runtime, reporter y veredictos, `--sort <campo>` (`date`, `device`, `model`, `runtime`, `reportId`, `reporter`) para ordenar de forma determinista y `--csv` para una tabla CSV compatible con hojas de cálculo (excluyente con `--json`/`--markdown`).

`export` convierte informes individuales o directorios completos en CSV (`--format csv`, por defecto) o JSON Lines (`--format jsonl`) sin conexión, con las mismas columnas, escape RFC 4180 y protección contra inyección de fórmulas que la exportación de la web. Escribe a stdout por defecto o a `--out <file>` (crea los directorios padre); si no se pasan rutas exporta `data/reports`. El CSV incluye siempre la cabecera y cada línea JSONL es un objeto plano por informe.

## Compartir un informe de campo

1. Ejecuta `fieldllm bench` en la máquina que quieras reportar.
2. Ejecuta `fieldllm submit <id>.json`. Valida el informe localmente, hace fork del repositorio si hace falta, crea la rama `report/<id>`, sube `data/reports/<id>.json` y abre la pull request con una tabla resumen de tus mediciones. `--dry-run` muestra la PR planificada sin llamar a GitHub.
3. Espera la revisión: CI valida el informe y ejecuta los guardas de seguridad de publicación; el maintainer (`@manustik`) revisa y aprueba cada PR antes de hacer squash merge. Al mergearse, tu máquina aparece en la web.

¿Prefieres hacerlo a mano? Copia el informe a `data/reports/<id>.json` (el nombre debe coincidir con el `id`), ejecuta `pnpm validate:data` y abre una pull request. Solo envía mediciones que hayas ejecutado de verdad y no edites los números a mano. Los informes con `source: "example"` se rechazan en `data/reports/`.

**¿Sin GPU?** También puedes ayudar con documentación o traducciones, elegir una [good first issue](https://github.com/manustik/fieldllm/issues?q=is%3Aissue%20state%3Aopen%20label%3A%22good%20first%20issue%22), mejorar el CLI o la web, o difundir el conjunto de datos. Lee [CONTRIBUTING.md](CONTRIBUTING.md).

## Qué se recoge (y qué no)

Un informe contiene: sistema operativo y versión, arquitectura/modelo de CPU, núcleos lógicos, RAM, nombre de GPU(s) con VRAM/driver/backend opcionales, nombre y versión del runtime, id y metadatos del modelo, ajustes del perfil, métricas crudas por run, un handle opcional de quien reporta y notas opcionales.

**No** contiene: hostname, usuario, dirección IP, prompts, salidas del modelo, claves de API ni archivos. Los informes son archivos JSON públicos revisados en Git y publicados bajo CC BY 4.0. La web publica además el conjunto validado completo como JSON estático en [`/reports.json`](https://manustik.github.io/fieldllm/reports.json) y permite exportar la vista filtrada de la tabla como CSV o JSON.

## Contribuir

Cualquier contribución es bienvenida; un solo benchmark ya es una aportación real.

- **Informes de campo:** `fieldllm bench` → `fieldllm submit <report.json>`.
- **Código, web, documentación, traducciones:** empieza por una [good first issue](https://github.com/manustik/fieldllm/issues?q=is%3Aissue%20state%3Aopen%20label%3A%22good%20first%20issue%22) o abre una issue/discusión antes de un cambio grande. Lee [CONTRIBUTING.md](CONTRIBUTING.md) y el [Código de Conducta](CODE_OF_CONDUCT.md).
- **Preguntas e ideas:** [GitHub Discussions](https://github.com/manustik/fieldllm/discussions).
- **Seguridad:** nunca publiques vulnerabilidades en una issue pública; sigue [SECURITY.md](SECURITY.md) (aviso privado de GitHub).

**Cómo entran los cambios:** `main` está protegida. Cada pull request necesita CI en verde (`check`), aprobación del code owner (`@manustik`), conversaciones resueltas y rama actualizada; solo se permite squash merge, y force-push y borrado de ramas están bloqueados. Los workflows de PRs desde forks requieren aprobación del maintainer y nunca reciben secretos. Los paquetes publicados en npm son inertes (sin scripts de instalación/lifecycle), tienen dependencias de runtime en una allowlist y se publican manualmente por el maintainer con 2FA. Detalles en [SECURITY.md](SECURITY.md) y [RELEASING.md](RELEASING.md).

## Estructura del repositorio

```
packages/core   Schema Zod compartido, perfiles de carga, reglas de veredicto, generador de JSON Schema (fieldllm-core)
packages/cli    CLI fieldllm: detect, bench, submit, validate, profiles, schema
site/           Web estática Astro generada desde data/reports al compilar
data/reports/   Informes de campo de la comunidad (un JSON por informe, nombre <id>.json)
data/examples/  Ejemplos sintéticos para docs y tests
docs/           Banner, captura y launch kit
scripts/        Guardas de CI (seguridad de publicación)
schema/         JSON Schema generado para los informes
```

## Desarrollo

```bash
pnpm install
pnpm build
pnpm test
pnpm check                     # build + guarda de publicación + tests + validación de datos/ejemplos
node packages/cli/dist/index.js bench --profiles short-chat --repeats 1
pnpm dev:site                  # servidor de desarrollo Astro en http://localhost:4321
FIELDLLM_INCLUDE_EXAMPLES=1 pnpm build:site   # previsualiza la web con el ejemplo sintético
pnpm schema                    # regenera schema/report.schema.json
```

Consulta [CONTRIBUTING.md](CONTRIBUTING.md) para la estructura, reglas de diseño y checklist de PRs.

## Hoja de ruta

- [x] Dos perfiles de carga con veredictos y prompts a prueba de caché
- [x] `fieldllm submit` para abrir PRs de datos con `gh`
- [x] Gobernanza del repo + guardas de cadena de suministro npm, Dependabot y política de seguridad
- [ ] Más perfiles (bucle de agente multi-turno, prompt estilo RAG con instrucciones enterradas en medio del contexto)
- [ ] Más metadatos de runtimes (LM Studio, llama.cpp server, MLX, vLLM) y multi-GPU
- [x] Web: exportación JSON/CSV filtrada y endpoint de dataset completo `/reports.json`
- [ ] Web: páginas de estimación cuando aún no hay un informe medido
- [ ] Traducción al español de la web y guías de runtimes escritas por la comunidad
- [ ] Exportación de datos abiertos (SQLite/Parquet) y procedencia de release con trusted publishing

¿Tienes una idea o quieres encargarte de alguna? Abre una [discusión](https://github.com/manustik/fieldllm/discussions) o una issue.

## Licencia

- Código: [MIT](LICENSE)
- Datos en `data/`: [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)
