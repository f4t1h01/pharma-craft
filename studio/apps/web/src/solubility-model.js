import model from "../../../dist/solubility-model.json" with { type: "json" };

export const solubilityModel = model;

function decline(status, reason, datasetSplit = null) {
    return { status, reason, logS: null, lower: null, upper: null, datasetSplit };
}

function supportedStructure(smiles, formula) {
    if (!smiles || !formula || smiles.includes(".") || smiles.includes("*")) return false;
    // In canonical RDKit SMILES ordinary neutral atoms are unbracketed.
    // Accept pyrrolic H and explicit tetrahedral stereocenters. Abstain on
    // isotopes, charged centers, radical atoms and unusual valence forms.
    const brackets = smiles.match(/\[[^\]]*\]/g) || [];
    if (brackets.some(token => !/^\[(?:nH|C@@?H?)\]$/.test(token))) return false;
    if (!/^(?:[A-Z][a-z]?\d*)+$/.test(formula)) return false;
    const elements = formula.match(/[A-Z][a-z]?/g);
    return elements.includes("C") && elements.every(el => model.allowedElements.includes(el));
}

/** Input is an already validated record from local RDKit or RDKit.js. */
export function predictSolubility(record) {
    if (!record || typeof record.smiles !== "string" || typeof record.formula !== "string"
        || !Array.isArray(record.fp) || !record.fp.length || !model.features.every(k => Number.isFinite(record[k]))) {
        return decline("unsupported", "A complete locally calculated structure record is required.");
    }
    const datasetSplit = Object.hasOwn(model.referenceSplits, record.smiles) ? model.referenceSplits[record.smiles] : null;
    if (!supportedStructure(record.smiles, record.formula) || record.charge) {
        return decline("unsupported", "The model covers single, neutral organic structures with supported elements and valence.");
    }
    const fp = new Set(record.fp);
    if ([...fp].some(bit => !Number.isInteger(bit) || bit < 0 || bit >= 2048)) {
        return decline("unsupported", "A valid 2,048-bit Morgan fingerprint is required.");
    }
    // The server sends rounded properties while the browser retains its raw
    // descriptor doubles. Use the precision used in the training table.
    const input = model.features.map(key => {
        const precision = key === "tpsa" ? 2 : 3;
        return Number(record[key].toFixed(precision));
    });
    const outside = input.findIndex((value, i) => value < model.ranges[i][0] || value > model.ranges[i][1]);
    if (outside !== -1) return decline("out-of-domain", model.features[outside] + " is outside the training range.", datasetSplit);
    const hasNeighbor = model.trainingFingerprints.some(neighbor => {
        let common = 0;
        for (const bit of neighbor) if (fp.has(bit)) common++;
        return common / (fp.size + neighbor.length - common) >= model.minSimilarity;
    });
    if (!hasNeighbor) return decline("out-of-domain", "No training structure reaches the minimum fingerprint similarity.", datasetSplit);
    const logS = input.reduce((value, x, i) => value + x * model.weights[i], model.intercept);
    return { status: "estimated", reason: "", logS, lower: logS - model.intervalRadius, upper: logS + model.intervalRadius, datasetSplit };
}
