# Recetas de runtimes

Obtener informes `fieldllm` comparables depende de que el runtime acepte el prompt de `long-context` (~8k tokens) sin truncarlo silenciosamente. Esta página reúne recetas de configuración listas para copiar y pegar y errores comunes de los runtimes locales compatibles.

Los ejemplos asumen los endpoints por defecto que sondean `fieldllm detect` y `fieldllm bench`. Si usas otro host o puerto, pasa `--base-url http://127.0.0.1:<puerto>/v1`.

> **Verificado con:** la sintaxis de los comandos se comprobó el 2026-12-21 contra la documentación oficial de cada runtime. Solo Ollama tiene informes de campo reales en [`data/reports/`](../data/reports/) producidos desde este repositorio; las recetas de LM Studio, llama.cpp server y vLLM son recetas de documentación, no resultados de benchmark. Ningún número de ejemplo de abajo es una puntuación inventada.

## Ollama

Descarga un modelo pequeño y arranca Ollama con una ventana de contexto de 8k para que el prompt de `long-context` no se trunque:

```bash
ollama pull llama3.2:1b
# Linux / macOS: fija la longitud de contexto del proceso servidor
OLLAMA_CONTEXT_LENGTH=8192 ollama serve
```

PowerShell:

```powershell
ollama pull llama3.2:1b
$env:OLLAMA_CONTEXT_LENGTH = "8192"
ollama serve
```

Después ejecuta el benchmark en otra terminal:

```bash
fieldllm bench --runtime ollama --model llama3.2:1b --notes "Ollama <version>, OLLAMA_CONTEXT_LENGTH=8192"
```

Comprueba tu versión con `ollama --version` y anótala en `--notes`. Si `OLLAMA_CONTEXT_LENGTH` se define en un servidor o servicio que ya está en marcha, reinícialo para que tome el nuevo valor.

**Alternativa: un modelo con `num_ctx` incluido.**

```text
FROM llama3.2:1b
PARAMETER num_ctx 8192
```

Guárdalo como `Modelfile` y ejecuta:

```bash
ollama create llama3.2-8k -f Modelfile
fieldllm bench --runtime ollama --model llama3.2-8k --notes "Ollama <version>, num_ctx=8192"
```

**Qué esperar del recuento de prompt:** el perfil `long-context` apunta a ~8.192 tokens de prompt, y el tokenizador puede acercar el recuento informado a ese objetivo (aproximadamente 8.1k–8.2k en muchos modelos). Si el `promptTokensMedian` del informe queda muy por debajo, el prompt se truncó. Por ejemplo, el informe real de CPU [`2026-12-17-intel-uhd-graphics-730-llama3-2-1b-ollama-2aba.json`](../data/reports/2026-12-17-intel-uhd-graphics-730-llama3-2-1b-ollama-2aba.json) registró 6.583 tokens de prompt para el perfil de 8k, por lo que `fieldllm bench` avisa cuando los tokens de prompt informados quedan muy lejos del objetivo. Sube la ventana de contexto (o baja `--context-tokens`) si ves ese aviso.

## LM Studio

1. Instala LM Studio y descarga un modelo en la aplicación.
2. Arranca el servidor local: abre la pestaña **Developer** y pulsa **Start Server** (puerto por defecto `1234`), o ejecuta `lms server start` si la CLI `lms` está en tu `PATH`.
3. Carga un modelo (desde la GUI o con `lms load <modelo>`) y comprueba el id del modelo que muestra LM Studio o `http://127.0.0.1:1234/v1/models`.
4. Ejecuta el benchmark con el nombre de runtime `lm-studio`:

```bash
fieldllm detect
fieldllm bench --runtime lm-studio --model <model-id> --notes "LM Studio <version>"
```

El endpoint compatible con OpenAI por defecto es `http://127.0.0.1:1234/v1`. Cuando está disponible, `fieldllm` también lee metadatos del modelo (`arch` como familia y `quantization`) del endpoint nativo `GET /api/v0/models` de LM Studio; si falta o devuelve una respuesta inesperada, los metadatos se infieren del id del modelo.

## llama.cpp server

Compila o instala `llama-server` del proyecto llama.cpp y arráncalo con contexto suficiente para el prompt de 8k más los tokens de salida y de plantilla de chat (por ejemplo 16k):

```bash
llama-server \
  -m ./models/llama-3.2-3b-instruct-q4_k_m.gguf \
  --host 127.0.0.1 \
  --port 8080 \
  -c 16384
```

El endpoint compatible con OpenAI por defecto es `http://127.0.0.1:8080/v1`. `fieldllm` lee la build del servidor desde `/props` (`build_info`) cuando está disponible. Consulta `/v1/models` (o la salida de arranque del servidor) para obtener el id del modelo y ejecuta:

```bash
fieldllm bench --runtime llama-cpp --model <model-id> --notes "llama-server -c 16384, <build/version>"
```

`-c` es un alias de `--ctx-size`. Un contexto de 8.192 tokens puede quedarse muy justo cuando se suman el presupuesto de salida del perfil y la plantilla de chat; por eso el ejemplo usa 16.384.

## vLLM

Arranca el servidor compatible con OpenAI de vLLM y asegúrate de que la longitud máxima de contexto del modelo sea al menos el prompt más el presupuesto de salida:

```bash
vllm serve <model> --host 127.0.0.1 --port 8000 --max-model-len 16384
```

El endpoint por defecto es `http://127.0.0.1:8000/v1`. `fieldllm` lee la versión de vLLM desde `/version` cuando está disponible. Usa el nombre del modelo servido que aparece en `/v1/models`:

```bash
fieldllm bench --runtime vllm --model <model-id> --notes "vLLM <version>, --max-model-len 16384"
```

Si el modelo soporta de forma nativa una ventana de contexto menor, baja `--context-tokens` (y anótalo en `--notes`) en lugar de forzar un `--max-model-len` mayor.

## Errores comunes

- **Truncado del prompt:** `fieldllm bench` avisa cuando los tokens de prompt informados están muy por debajo del objetivo del perfil. Revisa `promptTokensMedian` / los tokens de prompt por ejecución en el informe y sube la ventana de contexto del runtime (`OLLAMA_CONTEXT_LENGTH`, `num_ctx`, `-c` / `--ctx-size`, `--max-model-len`) o usa `--context-tokens` con un objetivo menor. Anota lo que cambiaste en `--notes`.
- **Modelo no cargado o varios modelos:** si el runtime expone más de un modelo, o no usa por defecto el que quieres, pasa `--model <id>`. Carga/descarga el modelo primero; una lista de modelos vacía suele significar que el servidor está arrancado pero no tiene ningún modelo disponible.
- **Puerto ocupado u otro host:** mueve el servidor a otro puerto y pasa `--base-url http://127.0.0.1:<puerto>/v1`. `fieldllm detect` solo sondea los puertos por defecto.
- **`stream_options` rechazado:** algunos servidores compatibles con OpenAI rechazan `stream_options`. La CLI reintenta automáticamente sin él; cuando la API omite usage, los recuentos de tokens se estiman (`usageSource` lo refleja), así que las métricas son menos exactas.
- **Forma de la URL:** `--base-url` debe apuntar a la raíz compatible con OpenAI terminada en `/v1` (se recortan las barras finales), no a `/v1/chat/completions`.
- **Servidor arrancado antes de cambiar ajustes:** reinicia el servidor tras cambiar variables de entorno de longitud de contexto o ajustes de la unidad de servicio y vuelve a ejecutar `fieldllm detect`.
