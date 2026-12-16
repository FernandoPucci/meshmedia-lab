# AVIF Tiled v3 — especificação normativa (#83)

**Estado:** especificação aprovada para BUILD; implementação incremental em
`src/meshmedia_lab/protocol/avif_tiled.py` e
`src/meshmedia_lab/application/avif_tiled.py`.

AVIF Tiled v3 transporta uma imagem como uma grade espacial de bitstreams AVIF
completos. O formato é uma extensão do descritor e dos registros `TL` dentro do
envelope MM1 v1; não é uma nova versão do cabeçalho MM1. MM1 v1, tiled/RLE v2,
AVIF monolítico, Grayscale e RGB332 permanecem inalterados.

## 1. Arquitetura e responsabilidades

```text
imagem -> aplicação/tiler espacial -> encoder AVIF (um bitstream por tile)
       -> TileBytePacketizer -> MM1 v1 + CRC -> transporte
       -> MM1 Receiver/CRC -> TileByteReassembler
       -> CompleteEncodedTile -> decoder AVIF -> renderer progressivo
```

- **Codec:** transforma pixels em um AVIF completo e independente por tile.
  Todos os tiles usam os mesmos parâmetros. O ESP32 não codifica nem decodifica
  AVIF.
- **Tiling espacial:** calcula retângulos row-major, incluindo tiles menores
  nas bordas. Não conhece framing ou transporte.
- **Framing MM1:** `Packet` continua responsável pelo cabeçalho de 19 bytes e
  CRC-16/CCITT-FALSE. Cada payload pode conter vários registros `TL`.
- **Packetizer:** divide bytes já codificados de cada tile em partes, sem
  interpretar AVIF, e calcula flags, offsets e contagens.
- **Reassembler:** valida apenas metadados, intervalos e bytes codificados.
  Não importa Pillow, decodificadores ou pixels. Só entrega um
  `CompleteEncodedTile` quando a cobertura do tile é exata.
- **Aplicação/decoder:** decodifica o tile completo e validado.
- **Renderer:** copia o retângulo decodificado para o canvas na posição real.
  Células sem tile permanecem `None`; não são preenchidas com pixels inventados.
- **Transporte:** UDP, memória e WebApp carregam os mesmos bytes. Nenhuma
  confirmação, ACK/NACK, retransmissão ou retomada é introduzida nesta versão.

Tiles espaciais não são fragmentos MM1: um tile é uma região da imagem e cada
um de seus registros `TL` é uma parte dos bytes de um arquivo AVIF completo.
Fragmentação interna AV1/AVIF continua sendo responsabilidade do codec e não é
exposta ao MM1. RLE não é aplicado aos bytes AVIF.

## 2. Descritor v3

O descritor aparece no início do payload do primeiro pacote:

```text
TD(2) | body_length(1) | body(24) | codec_parameters(4)
```

Inteiros usam ordem de rede (big-endian). O corpo é:

| Campo | Tipo | Valor/regra |
|---|---:|---|
| `version` | u8 | `3` |
| `flags` | u8 | `0` |
| `media_type` | u8 | `0x01` (`IMAGE`) |
| `codec` | u8 | `0x03` (`AVIF`) |
| `image_width` | u16 | `1..256` |
| `image_height` | u16 | `1..256` |
| `levels` | u16 | `0` |
| `encoded_length` | u32 | soma exata dos bytes dos AVIFs dos tiles |
| `compression_id` | u8 | `0` (`NONE`) |
| `tile_width` | u16 | `1..128` |
| `tile_height` | u16 | `1..128` |
| `tile_columns` | u16 | `ceil(image_width/tile_width)` |
| `tile_rows` | u16 | `ceil(image_height/tile_height)` |
| `parameters_length` | u8 | `4` no perfil AVIF v1 |

`body_length` é `24`; o prefixo sem parâmetros tem 27 bytes e o descritor
completo tem 31 bytes. A grade deve ter entre 1 e 16.384 tiles e ser exatamente
a grade derivada das dimensões.

Os quatro bytes de parâmetros são:

```text
parameter_version(u8) | quality(u8) | speed(u8) | subsampling_id(u8)
```

`parameter_version=1`, `quality=0..100`, `speed=0..10` e
`subsampling_id=0..3`. Opções de `save_options` não fazem parte do wire format
e são rejeitadas. O mapeamento normativo é:

| ID | Subsampling |
|---:|---|
| 0 | 4:0:0 |
| 1 | 4:2:0 |
| 2 | 4:2:2 |
| 3 | 4:4:4 |

O descritor v1 continua com corpo de 16 bytes, sem parâmetros. O descritor v2
continua com corpo de 20 bytes, `compression_id=RLE` e sem parâmetros. O parser
seleciona as regras pelo `body_length` e pela versão interna; não relaxa as
validações de v1/v2.

## 3. Registro `TL` v3

Cada parte ocupa:

```text
TL(2) | version(u8) | tile_index(u32) | part_number(u16)
     | part_count(u16) | tile_encoded_length(u32) | offset(u32)
     | data_length(u8) | part_data(data_length)
```

O cabeçalho fixo ocupa 20 bytes. `tile_index` é row-major:
`tile_row * tile_columns + tile_column`.

Regras normativas:

1. `version=3` e `tile_index < tile_columns * tile_rows`.
2. `1 <= part_count <= 8192` e `part_number < part_count`.
3. `1 <= tile_encoded_length <= 262.144`.
4. `data_length > 0` e `data_length <= tile_encoded_length - offset`.
5. `offset + data_length` não pode ultrapassar o tile.
6. Partes do mesmo tile não podem sobrepor bytes com dados diferentes.
7. A entrega só ocorre quando todos os `part_number` estão presentes e a
   união dos intervalos cobre exatamente `[0, tile_encoded_length)`.
8. Uma duplicata byte a byte idêntica é idempotente; uma duplicata conflitante
   invalida somente aquele tile e descarta seus bytes.

`encoded_length` do descritor é validado ao final como:

```text
encoded_length == sum(tile_encoded_length para cada tile completo)
```

Não inclui descritor, registros TL, cabeçalhos MM1, CRC ou bytes de transporte.

## 4. Flags e payload

As flags v3 são uma seleção exclusiva do caminho v3:

| Situação | Flags |
|---|---:|
| pacote único | `0x07` |
| primeiro pacote | `0x05` |
| intermediário | `0x00` |
| último pacote | `0x02` |

`0x04` aparece apenas no primeiro pacote porque identifica o descritor nele.
A ausência dessa flag nos pacotes intermediários é intencional e não altera a
semântica histórica de v1/v2.

O perfil operacional aceita payload MM1 `P=64..144` bytes. Isso preserva os
limites de transporte documentados: 144 no perfil conservador e 143 no caminho
BLE da WebApp. Para `P=64`, a primeira mensagem possui
`64 - 31 - 20 = 13` bytes de parte; mensagens normais possuem `64 - 20 = 44`.
Para `P=143` e `P=144`, as capacidades são respectivamente 92/123 e 93/124.
O pacote completo continua sendo `P + 21` bytes.

Como `262.144` bytes por tile exigem no máximo 5.960 partes no pior caso
`P=64` (13 bytes na primeira parte e 44 nas seguintes), o limite de 8.192
partes é coerente com os payloads suportados e com `total_fragments` MM1 u16
(`<=65.535`). O packetizer ainda rejeita qualquer transmissão que exceda
`65.535` pacotes MM1.

## 5. Limites e memória

O limite de tiles é **16.384**. Uma imagem 128x128 com tiles 1x1 tem
exatamente 16.384 regiões; imagens 256x256 continuam sujeitas a esse limite de
grade. O perfil permite tiles nominais `1..128` dentro de uma imagem lógica de
até 256x256.

| Recurso | Limite |
|---|---:|
| largura/altura lógica | 256 |
| área lógica | 65.536 pixels |
| tile nominal | `1..128` |
| tiles por sessão | 16.384 |
| bytes codificados por tile | 262.144 |
| bytes codificados por imagem | 2.097.152 |
| parâmetros | 32 bytes (4 usados no perfil v1) |
| partes por tile | 8.192 |
| memória de reassembly por sessão | 4 MiB |
| sessões simultâneas | 4 |
| memória global de reassembly | 16 MiB |
| pacotes MM1 por sessão | 65.535 |
| bytes/partes antes do descritor | 64 KiB / 1.024 registros |

Os 4 MiB por sessão reservam até 2 MiB de bytes codificados, mais até 2 MiB
para metadados, intervalos, fila de tiles prontos e a cópia temporária máxima
de um tile. A implementação contabiliza dados e metadados antes de cada
alocação; a memória global é a soma das reservas das sessões e não pode
ultrapassar 16 MiB. Tiles entregues ao decoder liberam os bytes de reassembly
imediatamente. O descritor não autoriza alocação baseada apenas em um u32 não
validado.

Registros v3 recebidos antes do descritor são aceitos somente depois de validar
o marcador/versão, comprimentos, `tile_encoded_length` e `part_count`. São
mantidos limitados à quarentena da sessão, no máximo 64 KiB e 1.024 registros.
Antes do descritor não se cria grade, não se escolhe codec e não se mistura
registro de outro `image_id`, contexto ou remetente.

## 6. Sessões, colisões e expiração

Não há `session_id` adicional no wire format. A chave lógica é:

```text
transport_context + sender_context + image_id
```

Exemplos: origem/destino UDP; instância do transporte em memória; canal mais
remetente na WebApp; canal mais identidade MeshCore quando disponível.
Sem identidade confiável, a chave reduz-se a canal + `image_id`; duas
transmissões simultâneas com o mesmo identificador são ambíguas e o receptor
rejeita o conflito, não mescla os bytes.

`image_id` deve ser único entre sessões ativas do mesmo contexto. Uma colisão
com metadados, descritor ou partes diferentes invalida somente a sessão
correspondente. Após expiração ou rejeição, o identificador permanece em
quarentena pelo timeout de sessão; fragmentos atrasados não reabrem a
transmissão antiga silenciosamente.

Recepção fora de ordem é permitida, inclusive TL antes do descritor, dentro dos
limites acima. Duplicatas idênticas são descartadas sem aumentar contadores.
Duplicatas conflitantes, intervalos sobrepostos conflitantes, versões
incompatíveis, flag inválida, descritor ausente após encerramento e excesso de
recursos causam rejeição da sessão, sem afetar outras sessões.

Timeouts de tile e sessão são parâmetros operacionais com relógio injetável nos
testes. A expiração descarta somente tiles incompletos; tiles já entregues
continuam no renderer. Um fragmento posterior a uma expiração/quarentena é
rejeitado, não anexado ao estado antigo.

## 7. Codec e compatibilidade

Cada tile é codificado como imagem AVIF completa e decodificável isoladamente.
A aplicação normaliza a entrada para um modo de cor comum, preferencialmente
RGB. A implementação reutiliza `AvifEncoder` e `AvifDecoder`; não há codec no
firmware MeshCore.

As versões verificadas no planejamento são Pillow `9.0.1` e
`pillow-avif-plugin 1.6.0`. Os quatro subsamplings foram aceitos e decodificados
em tiles `1x1`, `2x1`, `3x2`, `7x5` e `8x8`. Isso não é uma garantia universal:
versões de Pillow/plugin diferentes devem ser testadas e registradas.
Chrome suportar AVIF não implica que Python/Pyodide suporte AVIF; a WebApp
continua usando o caminho real disponível (Canvas/WASM no encode e Pyodide
somente quando comprovado).

## 8. Vetor normativo

AVIF de referência:

```text
dimensões: 4x3
quality: 60
speed: 6
subsampling: 4:2:0
tamanho: 333 bytes
SHA-256: dcab44a1e89d44e89185b5910b8046310d70bcede201b585671b3714d06ba042
```

Descritor completo (31 bytes):

```text
54 44 18 03 00 01 03 00 04 00 03 00 00 00 00 01
4d 00 00 04 00 03 00 01 00 01 04 01 3c 06 01
```

Para um tile de 333 bytes e um registro por pacote:

| Payload | pacotes | offsets | flags | CRC-16 |
|---:|---:|---|---|---|
| 64 | 9 | `0,13,57,101,145,189,233,277,321` | `05,00,00,00,00,00,00,00,02` | `4e87 3fc1 d1af 6eb2 248b 8ca4 cfcd 7bda d2c1` |
| 143 | 3 | `0,92,215` | `05,00,02` | `5b00 90f0 f1e7` |
| 144 | 3 | `0,93,217` | `05,00,02` | `2ea7 a4b4 2629` |

Os testes normativos conferem bytes reconstruídos, offsets, flags, contagens,
CRC, parsing de `Packet` e decodificação independente dos tiles.

## 9. Compatibilidade e limitações

- **MM1 v1:** cabeçalho, CRC, campos, flags históricas e limites preservados.
- **Descritor v1:** corpo de 16 bytes e parâmetros vazios preservados.
- **Tiled/RLE v2:** corpo de 20 bytes, registros de 14 bytes, RLE e flags
  preservados; nenhum parser v2 é relaxado.
- **AVIF monolítico:** continua no caminho legado `codec=0x03`, fragmentado
  como bytes opacos, sem descritor v1.
- **AVIF Tiled v3:** usa descritor/registro novos, `compression_id=NONE`,
  reassembly sem codec e entrega progressiva por tile.

Não há retransmissão, ACK/NACK, FEC para v3, retomada, tiles maiores que
128×128, imagens lógicas maiores que 128×128 ou interoperabilidade comprovada
com hardware MeshCore nesta implementação.

## 10. Execução dos testes

```bash
PYTHONPATH=src:. python3 -m unittest discover -s tests -p 'test_*.py'
python3 -m pytest -q
cd web && npm test
```
