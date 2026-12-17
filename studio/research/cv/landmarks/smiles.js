// Load the bundled, gzip-packed RDKit WASM once, on the first SMILES comparison.
// The four element classes match the visual detector. Coordinates are placeholders.
const parseSmilesWithRDKit = (() => {
  let ready;
  const symbols = ('* H He Li Be B C N O F Ne Na Mg Al Si P S Cl Ar K Ca Sc Ti V Cr Mn Fe Co Ni Cu Zn ' +
    'Ga Ge As Se Br Kr Rb Sr Y Zr Nb Mo Tc Ru Rh Pd Ag Cd In Sn Sb Te I Xe Cs Ba La Ce Pr Nd Pm Sm ' +
    'Eu Gd Tb Dy Ho Er Tm Yb Lu Hf Ta W Re Os Ir Pt Au Hg Tl Pb Bi Po At Rn Fr Ra Ac Th Pa U Np Pu ' +
    'Am Cm Bk Cf Es Fm Md No Lr Rf Db Sg Bh Hs Mt Ds Rg Cn Nh Fl Mc Lv Ts Og').split(' ');

  function formula(counts, charge) {
    // Hill notation. Isotopes contribute to the parent element count.
    const keys = [...counts.keys()].sort();
    const order = counts.has('C') ? ['C','H', ...keys.filter(s => s !== 'C' && s !== 'H')] : keys;
    const result = order.filter(s => counts.has(s))
      .map(s => s + (counts.get(s) === 1 ? '' : counts.get(s))).join('');
    return result + (!charge ? '' : (charge > 0 ? '+' : '-') + (Math.abs(charge) === 1 ? '' : Math.abs(charge)));
  }

  function readGraph(mol) {
    const doc = JSON.parse(mol.get_json());
    const m = doc.molecules[0];
    if (!m || doc.molecules.length !== 1 || !m.atoms.length)
      throw Error('Enter one molecule in SMILES notation.');
    const counts = new Map(), atoms = [], bonds = [], orders = [], indices = [];
    let charge = 0;
    const count = (s,n) => { if (n) counts.set(s,(counts.get(s) || 0) + n); };
    for (const a of m.atoms) {
      const symbol = symbols[a.z ?? doc.defaults.atom.z];
      if (!symbol || symbol === '*') throw Error('Specify an element for each atom. Wildcards are unsupported.');
      charge += a.chg ?? doc.defaults.atom.chg;
      count(symbol,1);
      count('H',a.impHs ?? doc.defaults.atom.impHs);
      // RDKit retains some explicit hydrogens, e.g. isotopes. Exclude them from the heavy-atom graph.
      indices.push(symbol === 'H' ? -1 : atoms.length);
      if (symbol !== 'H') atoms.push([0,0,['C','N','O'].includes(symbol) ? symbol : 'X']);
    }
    if (!atoms.length || atoms.length > 70) throw Error('Use a molecule with 1–70 heavy atoms.');
    const metadata = m.extensions?.find(e => e.name === 'rdkitRepresentation');
    const aromatic = new Set(metadata?.aromaticBonds);
    m.bonds.forEach((b,i) => {
      const [u,v] = b.atoms.map(id => indices[id]);
      if (u === -1 || v === -1) return;
      // RDKit JSON stores alternating single/double orders even for aromatic rings.
      const order = aromatic.has(i) ? 'aromatic' : [null,'single','double','triple'][b.bo ?? doc.defaults.bond.bo];
      if (!order) throw Error('Only single, double, triple and aromatic bonds are supported.');
      bonds.push([u,v]);
      orders.push(order);
    });
    const canonical = mol.get_smiles();
    if (canonical.includes('.')) throw Error('Use one connected structure without salts or separate fragments.');
    return {atoms,bonds,orders,canonical,formula:formula(counts,charge)};
  }

  return async function parse(smiles) {
    const s = typeof smiles === 'string' ? smiles.trim() : '';
    if (!s || /\s/.test(s)) throw Error('Enter one SMILES string without spaces or a compound name.');
    if (s.length > 4096) throw Error('This SMILES string is too long for the browser demo.');
    if (!window.PharmaRDKitLoad) throw Error('The offline RDKit bundle is missing.');
    if (!ready) ready = window.PharmaRDKitLoad().catch(err => { ready = null; throw err; });
    const rdkit = await ready;
    let mol;
    try {
      mol = rdkit.get_mol(s);
      if (!mol?.is_valid()) throw Error('RDKit could not parse this SMILES. Check the spelling and valence.');
      return readGraph(mol);
    } finally {
      mol?.delete();
    }
  };
})();

async function smilesGraph(smiles) {
  return parseSmilesWithRDKit(smiles);
}
