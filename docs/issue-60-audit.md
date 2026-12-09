# Auditoria técnica da Issue #60

**Branch auditada:** `feat/rle-tiled-progressive`  
**Base auditada:** branch `feat/rle-tiled-progressive`, com as correções de
auditoria registradas nesta revisão.  
**Escopo:** RLE e empacotamento independente de tiles. O framing de tiles, o
reassembler progressivo e alterações no Transmission Descriptor não foram
implementados nesta etapa.

## Suíte automatizada

Comando executado:

```bash
PYTHONPATH=src:. python3 -m unittest discover -s tests -p 'test_*.py'
```

Resultado final: **149 testes aprovados, 0 reprovados**.

Antes da correção foram encontrados dois problemas:

1. O encoder RLE não produzia o vetor canônico misto da Issue #60:
   `AA AA 11 22 22 22`.
2. O teste de `62x64` fornecia 4096 bytes para uma imagem que exige 3968,
   portanto o próprio fixture do teste era inválido.

O encoder foi corrigido para a convenção canônica `literal + run` definida nos
vetores da issue. O fixture foi corrigido para produzir exatamente
`width * height` bytes.

## RLE

Cobertura aprovada:

- round-trip de dados aleatórios determinísticos;
- padrões constantes, alternados e mistos;
- comprimentos 1, 2, 127, 128, 129, 256, 257 e maiores;
- literais e runs limitados a 128 bytes;
- streams truncados;
- runs sem byte de valor;
- saída maior que `expected_size`;
- saída menor que `expected_size`;
- determinismo do encoder em execuções repetidas;
- vetores normativos da Issue #60.

## Tiles

Cobertura aprovada:

- RGB332 `64x64`;
- RGB332 `62x64`;
- RGB332 `64x62`;
- dimensões menores que `16x16`;
- tiles de borda com dimensões reduzidas;
- grayscale com 2, 4, 8, 16 e 256 níveis;
- reinício do empacotamento de bits em cada tile;
- reconstrução byte a byte da representação codificada;
- reconstrução pixel a pixel comparada ao decoder completo de RGB332 e
  grayscale;
- geometria row-major e posições dos tiles.

Essa validação é do módulo standalone `split_image_tiles`. Não é ainda uma
validação de transporte.

## Integridade, perdas e progressão

**Não aprovável nesta branch.**

Esta branch não contém `TileReassembler`, framing de partes, identificador de
parte, timeout por tile ou callback de renderização progressiva. Portanto não
é possível executar honestamente os seguintes testes de produção:

- perda do primeiro/intermediário/último fragmento;
- duplicatas de partes idênticas ou conflitantes;
- perda de tile completo;
- tile incompleto não renderizado;
- timeout preservando tiles já renderizados;
- chegada fora de ordem de partes de um mesmo tile.

Foram geradas imagens standalone completas e parciais removendo tiles inteiros.
Essas imagens demonstram a composição espacial e as lacunas, mas **não provam**
o comportamento do receptor MM1.

## Transmission Descriptor

Os testes existentes do descritor v1 foram executados e aprovados, incluindo:

- vetores binários de serialização/parsing;
- truncamentos;
- versões, flags, codecs, dimensões e levels;
- comprimentos;
- divergência entre descritor e header;
- CRC cobrindo o descritor;
- duplicatas e fragmentação fora de ordem.

O descritor **não foi alterado** nesta auditoria. Compressão tiled/RLE continua
sem contrato de transporte nesta branch.

## Benchmark experimental

Comando:

```bash
PYTHONPATH=src:. python3 benchmarks/issue60_audit.py \
  --output artifacts/issue-60-audit
```

Os tempos abaixo são medições de uma execução local, não estimativas:

| Codec / resolução | Bytes codec | RLE global | RLE por tiles | Encode ms | Decode ms |
|---|---:|---:|---:|---:|---:|
| RGB332 32x32 | 1024 | 945 | 990 | 0,63 | 0,22 |
| RGB332 62x64 | 3968 | 3200 | 3409 | 2,51 | 0,82 |
| Grayscale 32x32 | 512 | 486 | 503 | 0,28 | 0,07 |
| Grayscale 128x128 | 8192 | 6517 | 6957 | 5,02 | 1,38 |

O benchmark também registrou expansão:

| Caso sintético | Entrada | RLE | Resultado |
|---|---:|---:|---|
| Alternado 1024 bytes | 1024 | 1032 | expansão |
| Aleatório seed 7, 1024 bytes | 1024 | 1035 | expansão |

As contagens de pacotes MM1 bruto/global-RLE foram calculadas analiticamente
com payload 64 e estão marcadas no JSON como `mm1_packet_estimate`. A
quantidade de pacotes tiled **não foi inventada**, pois o framing ainda não
existe nesta branch.

## Artefatos

O benchmark gerou em `artifacts/issue-60-audit/`:

- imagens completas RGB332 e grayscale;
- imagens parciais com tiles ausentes;
- `report.json` com bytes, razões, expansão, contagens analíticas e tempos.

## Pendências antes da próxima etapa

1. Especificar e revisar formalmente o framing de partes de tile.
2. Definir a evolução do descritor sem alterar silenciosamente MM1 v1.
3. Implementar `TileReassembler` com estados, duplicatas, timeout e isolamento
   de falhas.
4. Reexecutar a bateria de perdas e progressão antes de integrar TX/RX.
