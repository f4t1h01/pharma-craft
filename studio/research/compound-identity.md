# Compound identity

PharmaCraft generates a Standard InChI from the submitted structure with the bundled browser RDKit, derives the full 27-character InChIKey and compares it with the reference index. This includes the stereochemical and isotopic portions of the key. Standard InChI standardizes some mobile-hydrogen tautomers into the same identity. A registry entry documents the recorded structure. Experimental characterization requires a separate source.

The local index contains the 40 PubChem structures recorded in `engine/catalog.json` plus two references checked on 2026-11-20.

| Compound | Standard InChIKey | Source |
| --- | --- | --- |
| N-(4-chlorophenyl)acetamide | GGUOCFNAWIODMF-UHFFFAOYSA-N | [PubChem CID 10871](https://pubchem.ncbi.nlm.nih.gov/compound/10871) |
| S-(4-chlorophenyl) ethanethioate | QERKIPHHPNUKGG-UHFFFAOYSA-N | [PubChem CID 11788703](https://pubchem.ncbi.nlm.nih.gov/compound/11788703), [Xi et al., compound 3r and experimental spectra](https://pmc.ncbi.nlm.nih.gov/articles/PMC6255024/) |

The explicit online action sends the full InChIKey to PubChem PUG REST and requests the record title and key. A single row bearing the same full key and a valid CID is required to show an online match. An HTTP 404 with a PubChem NotFound code yields a registry-specific absence result. Network failures, throttling, an ambiguous response and an unsupported input yield an unavailable result. The drug library, research campaigns, names, SMILES strings and assay results stay on the device during this operation. [PubChem PUG REST](https://pubchem.ncbi.nlm.nih.gov/docs/pug-rest)

Run `node --test research/test-compound-identity.mjs` to verify the local snapshot against the shipped browser toolkit and exercise the online response handling with deterministic fixtures.
