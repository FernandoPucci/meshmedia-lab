# Codecs de imagem

Este diretório contém as representações de imagem usadas pelo pipeline MM1
local. Os codecs não dependem de Pillow, Web Serial, UDP ou MeshCore; recebem
matrizes de pixels e devolvem bytes mais os metadados necessários para a
decodificação.

O contrato normativo dos identificadores, metadados e compatibilidade com MM1
esta em [`docs/transmission-profile.md`](../../../docs/transmission-profile.md).
Este README documenta a API Python; nao atribui IDs novos nem redefine o
significado dos campos do protocolo.

## Codecs disponíveis

| Codec | Identificador MM1 | Representação | Limite |
|---|---:|---|---:|
| Grayscale packed | `0x01` | `2`, `4`, `8`, `16` ou `256` níveis, pixels empacotados em bits | `128x128` |
| RGB332 | `0x02` | Um byte por pixel na ordem `RRRGGGBB`, sem alpha | `64x64` |

Grayscale16 e o caminho grayscale de referência usam `codec_id=0x01` e
`levels=16`; Grayscale16 nao possui um ID separado. No RGB332, o campo MM1
`levels` vale `0`, pois a profundidade `3/3/2` e fixa.

## Fronteira com o MM1

O encoder e o decoder sao responsabilidade da aplicacao cliente. No caminho
legado, o MM1 fragmenta e reassembla bytes opacos, preservando `codec`,
metadados, payload e CRC sem chamar um decoder. A aplicacao receptora seleciona
o decoder pelo `codec_id` depois da reassemblagem.

O descritor inline v1 atualmente valida somente Grayscale packed e RGB332. A
extensao tiled/RLE tambem conhece os codecs atuais e nao representa o contrato
generico do MM1 legado. Codecs futuros exigem registro proprio; este README nao
atribui IDs nem implementa AVIF.

## API mínima

```python
from meshmedia_lab.codec import ImageDecoder, ImageEncoder

pixels = (
    (0, 128),
    (255, 64),
)

encoded = ImageEncoder(width=2, height=2, levels=16).encode(pixels)
reconstructed = ImageDecoder().decode(encoded)
```

Para RGB332:

```python
from meshmedia_lab.codec import Rgb332Decoder, Rgb332Encoder

pixels = (
    ((255, 0, 0), (0, 255, 0)),
    ((0, 0, 255), (255, 255, 255)),
)

encoded = Rgb332Encoder(width=2, height=2).encode(pixels)
reconstructed = Rgb332Decoder().decode(encoded)
```

As aplicações locais usam Pillow somente na borda para carregar e salvar
imagens. Consulte [`apps/README.md`](../../../apps/README.md) para executar o
pipeline completo.

## Implementação e testes

- [`encoder.py`](encoder.py) e [`decoder.py`](decoder.py): grayscale packed;
- [`rgb332.py`](rgb332.py): encoder e decoder RGB332;
- [`rle.py`](rle.py): RLE byte-oriented independente do codec;
- [`tiles.py`](tiles.py): extração independente de tiles e tiles de borda;
- [`tests/unit/test_codec.py`](../../../tests/unit/test_codec.py): grayscale;
- [`tests/unit/test_rgb332.py`](../../../tests/unit/test_rgb332.py): RGB332;
- [`docs/transmission-profile.md`](../../../docs/transmission-profile.md):
  registro de codecs e parâmetros;
- [`docs/rgb332-experiment.md`](../../../docs/rgb332-experiment.md): experimento
  visual e contrato RGB332.

RLE é selecionado separadamente do codec de imagem no framing tiled. O
`TileReassembler` só decodifica um tile depois de receber todas as suas partes e
validar o tamanho expandido. Consulte
[`docs/tiled-transmission.md`](../../../docs/tiled-transmission.md).

Não reimplemente os codecs na WebApp. A integração browser-only deverá reutilizar
esta implementação Python quando o runtime compatível for validado.
