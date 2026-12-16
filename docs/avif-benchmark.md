# Benchmark AVIF, RGB332 e Grayscale16

O benchmark da Issue #76 esta em
[`benchmarks/avif_comparison.py`](../benchmarks/avif_comparison.py). Ele
compara os mesmos arquivos de entrada para todos os codecs aplicaveis, sem
usar o tamanho do JPEG/PNG original como tamanho codificado para transmissao.

## Execucao

Instale o suporte local e AVIF:

```bash
python3 -m pip install -e '.[local,avif]'
```

Execute a matriz padrao:

```bash
PYTHONPATH=src:. python3 benchmarks/avif_comparison.py
```

O comando gera:

```text
artifacts/avif-comparison/results.json
artifacts/avif-comparison/results.csv
```

Uma execucao reduzida e reproduzivel:

```bash
PYTHONPATH=src:. python3 benchmarks/avif_comparison.py \
  --resolution 32x32 \
  --payload 64 \
  --quality 30 --quality 60
```

As pastas de fixtures usadas sao:

| Resolucao alvo | Pasta de entrada |
|---|---|
| `32x32` | `test-images/32x32` |
| `64x64` | `test-images/62x64` |
| `128x128` | `test-images/128x128` |

O nome historico `62x64` e preservado no repositorio, mas as imagens sao
redimensionadas para o alvo `64x64`. RGB332 nao foi executado em `128x128`
nesta rodada historica; os codecs atuais aceitam dimensoes de até `256x256`.

## Variaveis e metricas

O benchmark registra o commit, versoes Python/Pillow, ambiente, arquivo de
entrada, dimensoes, codec, `codec_id`, parametros, limite de payload e:

- `encoded_bytes`: bytes efetivamente produzidos pelo codec;
- `source_file_bytes`: tamanho do arquivo original, apenas informativo;
- `fragment_count`, `header_bytes`, `crc_bytes`, `overhead_bytes` e `wire_bytes`;
- tempos de encode e decode separados;
- MSE, PSNR, SSIM global, igualdade de pixels e quantidade de pixels diferentes.

O custo MM1 usa o modo legado, sem descritor:

```text
fragment_count = ceil(encoded_bytes / payload_limit)
wire_bytes = encoded_bytes + fragment_count * (19 + 2)
```

Os resultados sao `local-benchmark`; nao representam airtime, perda, latencia
ou entrega em MeshCore/LoRa. As metricas de qualidade nao substituem a
verificacao de reconstrução.
