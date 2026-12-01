# Third-party model licences and notices

<!-- Generated from models/licences.json by `npm run models:notices`. Do not edit by hand: the unit test fails when this page is out of date. -->

Owner policy, 28 Nov 2026: only openly licensed models may ship. A model passes only if its weights licence allows commercial redistribution AND is not undermined by non-commercial, research-only or unverified training-data terms. GREEN = clean. AMBER = explicit open licence but training data or weights terms not fully confirmed (listed in docs/notices/THIRD-PARTY-MODELS.md for the owner). RED = cannot show it is clean; must not ship by default (shipDefault false, out of the installer, off by default). Not legal advice. Source: licence audit of 28 Nov 2026 (nothing downloaded, no licence accepted).

Adding a model requires an entry in `models/licences.json` with a verdict. `src/core/modelLicences.test.ts` (run by `npm test` and so by CI) fails otherwise.

## Summary

| Model | Verdict | Where | In default build | Feature |
| --- | --- | --- | --- | --- |
| BioCLIP v1 (species, 8-bit image encoder) | **RED** | download | no | Species suggestions |
| BiRefNet_lite (fine subject edges) | **RED** | download | no | Fine subject edges pack |
| EfficientSAM-Ti (tap to select) | **RED** | download | no | Tap to select pack |
| Species vector files made with BioCLIP | **RED** | tooling | no | Species suggestions (reference vectors) |
| U2-Netp (subject mask) | **RED** | download | no | Subject mask for masks and crops |
| BioCLIP 2 (species names for best photos and picks) | **AMBER** | download | yes | Species names for best photos and picks (V3); species second opinion (V2) |
| CLIP ViT-B/32 (image + text encoders, category gate, text search) | **AMBER** | data | yes | V2 only: category gate before species. Since 1 Dec 2026 no build carries or downloads the CLIP model files (owner: "drop anything unused"; InFlight V3 never runs CLIP) and the never-shipped search-by-description text pack (no pinned size) is gone; only the three label vector files in src/assets, which V2 imports, remain |
| DINOv2 ViT-S/14 (burst grouping; RF-DETR backbone) | **AMBER** | retired | no | V2 only: burst and similar-frame grouping. Not shipped since 1 Dec 2026 (InFlight V3 never runs it) |
| Florence-2-base (tooling only) | **AMBER** | tooling | no | Vision lab and model scripts only; not in the app |
| NAFNet-SIDD-w32 (learned noise reduction) | **AMBER** | download | no | Learned noise reduction pack |
| Own species head (DINOv2 + head trained on the owner's photos) | **AMBER** | data | yes | Own species model (research preview, off by default) |
| PP-OCRv5 mobile detector + English recogniser | **AMBER** | download | no | Aircraft markings reader (opt-in download) |
| RF-DETR Nano (second subject finder) | **AMBER** | installer | yes | Second subject finder pack |
| SAM 2.1 hiera-tiny (subject outline) | **AMBER** | download | yes | One-tap and box-prompted subject outline for V3 masks and framing (desktop) (also V2 tap to select, replacing EfficientSAM-Ti) |
| SigLIP 2 ViT-B/16 (subject labels) | **AMBER** | download | yes | Subject labels for V3 (what kind of subject: bird, aircraft, landscape...), to steer edits, masks and framing |
| SmolVLM2 256M / 500M (photo check, vision critic) | **AMBER** | download | no | Photo check / vision critic |
| YOLOX-Tiny (subject detector) | **AMBER** | installer | yes | Culling subject detector |
| CLIP tokenizer | **GREEN** | tooling | no | Tool only (category vector generation) |
| Species names (IOC, Reptile Database, GBIF, Wikidata) | **GREEN** | data | yes | Species label files |

## RED: must not ship by default

| Model | Code licence | Weights licence | Training data | Why | Reviewed | Sources |
| --- | --- | --- | --- | --- | --- | --- |
| BioCLIP v1 (species, 8-bit image encoder) | MIT | MIT tag | TreeOfLife-10M: iNat21 (non-commercial research and education only), BIOSCAN-1M (CC BY-NC-SA), EOL (CC0 to CC BY-NC-SA); initialised from OpenAI CLIP | Training data includes non-commercial terms; no statement that weights may be used commercially. Stripped from builds (scripts/red-model-files.mjs). | 2026-11-28 | <https://huggingface.co/imageomics/bioclip> <https://github.com/visipedia/inat_comp/tree/master/2021> <https://huggingface.co/datasets/imageomics/TreeOfLife-10M> |
| BiRefNet_lite (fine subject edges) | MIT | MIT tag | DIS5K (non-commercial research and education only; commercial use prohibited without author permission), plus DUTS, HRSOD and others unconfirmed | Training set DIS5K terms (read first-hand) prohibit commercial use without permission; other sets unconfirmed. Download only since #1960; not in models/desktop-packs.json. | 2026-11-28 | <https://huggingface.co/ZhengPeng7/BiRefNet_lite> <https://github.com/ZhengPeng7/BiRefNet> <https://raw.githubusercontent.com/xuebinqin/DIS/main/DIS5K-Dataset-Terms-of-Use.pdf> |
| EfficientSAM-Ti (tap to select) | Apache-2.0 | not stated | SA-1B (Meta: 'research purposes only'; licence text not readable) and ImageNet pretraining (from memory, not read) | Cannot show neither SA-1B nor ImageNet pretraining permits commercial use; no weights licence. Download only since #1960; not in models/desktop-packs.json. | 2026-11-28 | <https://github.com/yformer/EfficientSAM> <https://ai.meta.com/datasets/segment-anything/> |
| Species vector files made with BioCLIP | n/a (data) | n/a | BioCLIP text embeddings of species names; the names themselves are CC BY 4.0 / CC0 | Inherits BioCLIP's verdict (embeddings are BioCLIP output). The name lists are clean. Test-only data (models/test-only-models.json), stripped from every build since #1960. | 2026-11-28 | <https://huggingface.co/imageomics/bioclip> |
| U2-Netp (subject mask) | Apache-2.0 | not stated | DUTS (ImageNet-derived images; annotations 'all rights reserved by the original authors'; no commercial grant) | Weights trained on DUTS, which carries no commercial grant; weights licence not stated. Out of the default installer since #1960 (browser tests use a stand-in, src/core/subjectStandIn.ts). | 2026-11-28 | <https://raw.githubusercontent.com/xuebinqin/U-2-Net/master/LICENSE> <http://saliencydetection.net/duts/> |

## AMBER: for the owner to review

| Model | Code licence | Weights licence | Training data | Why | Reviewed | Sources |
| --- | --- | --- | --- | --- | --- | --- |
| BioCLIP 2 (species names for best photos and picks) | MIT | MIT tag | TreeOfLife-200M (iNaturalist/GBIF, observation.org, EOL, BIOSCAN; licensing prose not readable) plus 26M LAION-2B replay samples | MIT weights; TreeOfLife-200M training data includes some non-commercial images, so it cannot be shown fully clean. Owner decision 30 Nov 2026 ("They are safe"): ship as an opt-in desktop download, default on for best photos and picks only, always shown as a suggestion, never a fact (no confirm step yet), skipped unless the labels say a living subject, kill switch species-best-picks. Was RED under the strict reading of 28 Nov 2026. | 2026-11-30 | <https://huggingface.co/imageomics/bioclip-2> <https://github.com/Imageomics/bioclip/blob/main/LICENSE> <https://huggingface.co/datasets/imageomics/TreeOfLife-200M> <owner decision 30 Nov 2026> |
| CLIP ViT-B/32 (image + text encoders, category gate, text search) | MIT | MIT tag (Xenova ONNX copy) | Undisclosed web-crawled image-caption pairs | MIT is explicit, but OpenAI's model card says any deployed use, commercial or not, is out of scope, and the data is undisclosed. Leaning RED; a policy call for the owner. Whether the three vectors.json files were built with CLIP text was not verified. 1 Dec 2026: clip-vit-b32-vision-uint8.onnx (88.6 MB) left models/bundled-models.json and the clip-vit-b32-text-int8 pack left the catalogue, so the model itself ships nowhere; shipDefault stays true only for the three vectors.json files, which leave the build with V2's entry (#2170). | 2026-11-28 | <https://github.com/openai/CLIP/blob/main/model-card.md> <https://huggingface.co/Xenova/clip-vit-base-patch32> |
| DINOv2 ViT-S/14 (burst grouping; RF-DETR backbone) | Apache-2.0 | Apache-2.0 (README and HF tag) | LVD-142M: described only as curated images; terms not confirmed | Explicit Apache grant; training-data terms unconfirmed. Low risk. 1 Dec 2026 (owner: "drop anything unused"): dinov2-small-fp16.onnx (44.9 MB) left models/bundled-models.json, so no build carries it; V2 code still names the id. RF-DETR's DINOv2 backbone is inside rfdetr-nano-fp16.onnx and is unaffected. | 2026-11-28 | <https://github.com/facebookresearch/dinov2> <https://huggingface.co/facebook/dinov2-small> |
| Florence-2-base (tooling only) | MIT | MIT tag | FLD-5B; terms not confirmed | Appears only in scripts/models/manifest.json and tools/vision-lab. Confirm before it ever ships. | 2026-11-28 | <https://huggingface.co/microsoft/Florence-2-base> |
| NAFNet-SIDD-w32 (learned noise reduction) | MIT (plus Apache-2.0 for BasicSR) | not stated (Google Drive / Baidu only) | SIDD train; dataset authors state MIT, nothing on rights in the photographed scenes | Dataset owners state MIT, but there is no weights licence and scene rights are unstated. Email Megvii and the SIDD authors to upgrade. Also OFF by default on quality (owner decision 29 Nov 2026): on the TrueDetail benchmark it kept 36% of fine contrast against 94% for the conventional path and failed the full-resolution detail check on every subject crop. Not in the installer; the conventional denoise is what people get. | 2026-11-28 | <https://github.com/megvii-research/NAFNet> <https://abdokamel.github.io/sidd/> |
| Own species head (DINOv2 + head trained on the owner's photos) | Apache-2.0 (DINOv2 base; head is InFlight's own) | Head: InFlight's own, trained on the owner's photos. Base DINOv2: Apache-2.0 | The owner's own photos (not in Git) over frozen DINOv2 embeddings (LVD-142M, terms unconfirmed) | Head is clean (own data, own code); it inherits DINOv2's AMBER (low) because the frozen base's training-data terms are unconfirmed. Preview, off by default. The head file is in the installer; the feature is off. | 2026-11-29 | <docs/species-own-model.md> <https://github.com/facebookresearch/dinov2> |
| PP-OCRv5 mobile detector + English recogniser | Apache-2.0 | Apache-2.0 (repo and HF tags) | Not described anywhere read | Explicit Apache grant; training data undescribed. Low risk. | 2026-11-28 | <https://github.com/PaddlePaddle/PaddleOCR/blob/main/LICENSE> <https://huggingface.co/PaddlePaddle/PP-OCRv5_mobile_det> |
| RF-DETR Nano (second subject finder) | Apache-2.0 | Apache-2.0 for Nano only (larger sizes are PML, not ours) | COCO; DINOv2 backbone inherits its caveats | Apache confirmed for Nano; inherits DINOv2 and COCO caveats. Low risk. | 2026-11-28 | <https://github.com/roboflow/rf-detr/blob/develop/LICENSE> <https://huggingface.co/Roboflow/rf-detr-nano> |
| SAM 2.1 hiera-tiny (subject outline) | Apache-2.0 | Apache-2.0 (facebookresearch/sam2 LICENSE covers code and checkpoints; onnx-community export of the same checkpoint) | SA-1B and SA-V (Meta; research-oriented dataset terms) | Explicit Apache-2.0 for code and checkpoints; dataset terms are research-oriented. AMBER-low. Owner decision 30 Nov 2026: opt-in desktop download, default on for masks, kill switch subject-outline. Replaces the RED EfficientSAM-Ti and BiRefNet_lite packs (BiRefNet stays RED and out of every build); edges are refined classically (guided filter). | 2026-11-30 | <https://huggingface.co/facebook/sam2.1-hiera-tiny> <https://github.com/facebookresearch/sam2/blob/main/LICENSE> <https://huggingface.co/onnx-community/sam2.1-hiera-tiny-ONNX> <owner decision 30 Nov 2026> <https://huggingface.co/onnx-community/sam2.1-hiera-tiny-ONNX/tree/814a066640debee5a91e70aa401fb8e17e030503> |
| SigLIP 2 ViT-B/16 (subject labels) | Apache-2.0 | Apache-2.0 (google/siglip2-base-patch16-224 model card; onnx-community export of the same checkpoint) | WebLI (Google; terms not published) | Explicit Apache-2.0 for code and weights; training data terms not published. AMBER-low. Owner decision 30 Nov 2026: opt-in download, default on after a one-line consent, kill switch subject-labels. Only the image encoder ships; the 24 label vectors (src/assets/siglip2/vectors.json) are the text encoder's outputs, made once in Node. | 2026-11-30 | <https://huggingface.co/google/siglip2-base-patch16-224> <https://huggingface.co/onnx-community/siglip2-base-patch16-224-ONNX> <https://github.com/google-research/big_vision/blob/main/LICENSE> <owner decision 30 Nov 2026> |
| SmolVLM2 256M / 500M (photo check, vision critic) | Apache-2.0 | Apache-2.0 tag | Ten fine-tune sets, at least one academic-research-only (LLaVA-Video-178K, to verify); FineVideo and M4-Instruct carry caveats; six sets unchecked; SigLIP encoder on WebLI (terms not stated) | Apache licence, but at least one stated training source is academic-only. Biggest open question of the AMBER set. Email HuggingFaceTB. | 2026-11-28 | <https://huggingface.co/HuggingFaceTB/SmolVLM2-256M-Video-Instruct> <https://huggingface.co/HuggingFaceTB/SmolVLM2-500M-Video-Instruct> |
| YOLOX-Tiny (subject detector) | Apache-2.0 | not stated (release downloads) | COCO (annotations CC BY 4.0 from memory; images mixed Flickr licences; terms page returned no text) | Apache code, weights licence not stated, COCO terms not confirmed. Widely shipped commercially. Low risk. | 2026-11-28 | <https://github.com/Megvii-BaseDetection/YOLOX> <https://cocodataset.org/#termsofuse> |

## Notices and attribution required

| Model | Code licence | Weights licence | What must ship | Notice file |
| --- | --- | --- | --- | --- |
| BioCLIP v1 (species, 8-bit image encoder) | MIT | MIT tag | MIT text; docs/notices/bioclip.txt | `docs/notices/bioclip.txt` |
| BiRefNet_lite (fine subject edges) | MIT | MIT tag | MIT text if kept | none yet |
| EfficientSAM-Ti (tap to select) | Apache-2.0 | not stated | Apache-2.0 text if kept | none yet |
| Species vector files made with BioCLIP | n/a (data) | n/a | IOC / GBIF / Wikidata attribution (NOTICE.md) | none yet |
| U2-Netp (subject mask) | Apache-2.0 | not stated | Apache-2.0 text if kept | none yet |
| BioCLIP 2 (species names for best photos and picks) | MIT | MIT tag | MIT text and copyright notice; docs/notices/bioclip2.txt | `docs/notices/bioclip2.txt` |
| CLIP ViT-B/32 (image + text encoders, category gate, text search) | MIT | MIT tag (Xenova ONNX copy) | MIT text; docs/notices/clip.txt | `docs/notices/clip.txt` |
| DINOv2 ViT-S/14 (burst grouping; RF-DETR backbone) | Apache-2.0 | Apache-2.0 (README and HF tag) | Apache-2.0 text; docs/notices/dinov2.txt | `docs/notices/dinov2.txt` |
| Florence-2-base (tooling only) | MIT | MIT tag | MIT text if it ever ships | none yet |
| NAFNet-SIDD-w32 (learned noise reduction) | MIT (plus Apache-2.0 for BasicSR) | not stated (Google Drive / Baidu only) | MIT notice for NAFNet and for BasicSR (Apache-2.0) must ship | none yet |
| Own species head (DINOv2 + head trained on the owner's photos) | Apache-2.0 (DINOv2 base; head is InFlight's own) | Head: InFlight's own, trained on the owner's photos. Base DINOv2: Apache-2.0 | Apache-2.0 text for DINOv2; docs/notices/dinov2.txt | `docs/notices/dinov2.txt` |
| PP-OCRv5 mobile detector + English recogniser | Apache-2.0 | Apache-2.0 (repo and HF tags) | Apache-2.0 text; docs/notices/paddleocr.txt | `docs/notices/paddleocr.txt` |
| RF-DETR Nano (second subject finder) | Apache-2.0 | Apache-2.0 for Nano only (larger sizes are PML, not ours) | Apache-2.0 text | none yet |
| SAM 2.1 hiera-tiny (subject outline) | Apache-2.0 | Apache-2.0 (facebookresearch/sam2 LICENSE covers code and checkpoints; onnx-community export of the same checkpoint) | Apache-2.0 text; docs/notices/sam2.txt | `docs/notices/sam2.txt` |
| SigLIP 2 ViT-B/16 (subject labels) | Apache-2.0 | Apache-2.0 (google/siglip2-base-patch16-224 model card; onnx-community export of the same checkpoint) | Apache-2.0 text; docs/notices/siglip2.txt | `docs/notices/siglip2.txt` |
| SmolVLM2 256M / 500M (photo check, vision critic) | Apache-2.0 | Apache-2.0 tag | Apache-2.0 text; docs/notices/smolvlm2.txt | `docs/notices/smolvlm2.txt` |
| YOLOX-Tiny (subject detector) | Apache-2.0 | not stated (release downloads) | Apache-2.0 text | none yet |
| CLIP tokenizer | MIT | n/a | MIT text | none yet |
| Species names (IOC, Reptile Database, GBIF, Wikidata) | n/a (data) | n/a | Attribution in NOTICE.md | none yet |

Apache-2.0 and MIT both require the licence text and copyright notice to travel with the weights or code. Where "none yet" is shown for a model that ships, add the notice file before release.
