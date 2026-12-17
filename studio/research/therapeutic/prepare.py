"""Create a compact, attributed ChEMBL extract with reproducible inclusion rules."""
import csv
import json
import re
import urllib.request
from pathlib import Path
from rdkit import Chem, rdBase
from rdkit.Chem.Scaffolds.MurckoScaffold import MurckoScaffoldSmiles

ROOT = Path(__file__).resolve().parent
RAW = ROOT/"raw"
RAW.mkdir(exist_ok=True)
BASE = 'https://www.ebi.ac.uk/chembl/api/data/'


def page(file,url):
    path=RAW/file
    if not path.exists():
        with urllib.request.urlopen(BASE+url,timeout=90) as handle:
            text=handle.read()
        json.loads(text)
        path.write_bytes(text)
    return json.loads(path.read_bytes())


def pages(prefix,url,key):
    offset=0
    rows=[]
    while True:
        suffix=str(offset) if not prefix or offset else ''
        data=page(f'{prefix}{suffix}.json',url+'&offset='+str(offset))
        assert data['page_meta']['offset']==offset
        rows.extend(data[key])
        if not data['page_meta']['next']:
            assert len(rows)==data['page_meta']['total_count']
            return rows
        offset+=1000


def prepare():
    version=page("status.json","status.json")['chembl_db_version']
    assert version=='ChEMBL_37', 'New source version. Review and update the reference version before rebuilding.'
    classes=pages('classes','atc_class.json?limit=1000&only=level2,level2_description,level1,level1_description,level5','atc')
    groups={r['level2']:r['level2_description'].capitalize() for r in classes if r['level2_description']}
    rows=pages('','molecule.json?atc_classifications__isnull=false&only=molecule_chembl_id,pref_name,atc_classifications,molecule_structures,max_phase&limit=1000','molecules')
    assert len(set(r['molecule_chembl_id'] for r in rows))==len(rows)
    selected={}
    for r in rows:
        info=r.get("molecule_structures") or {}
        s=info.get("canonical_smiles")
        key=info.get('standard_inchi_key')
        codes=sorted({c[:3] for c in r['atc_classifications'] if c[:3] in groups})
        if not s or not key or not codes or not r['pref_name'] or '.' in s:
            continue
        with rdBase.BlockLogs():
            m=Chem.MolFromSmiles(s)
            if not m or not 6<=m.GetNumHeavyAtoms()<=80:
                continue
            atoms={a.GetSymbol() for a in m.GetAtoms()}
            if 'C' not in atoms or atoms-set('CHNOPSFI')-{'Cl','Br','B'}:
                continue
            if Chem.MolToInchiKey(m)!=key:
                continue
        if key in selected:
            old=selected[key]
            old['codes']=' '.join(sorted(set(old['codes'].split())|set(codes)))
            continue
        scaffold=MurckoScaffoldSmiles(mol=m,includeChirality=False) or "ACYCLIC"
        selected[key]=dict(key=key,id=r['molecule_chembl_id'],name=r['pref_name'].capitalize(),
                           smiles=s,codes=' '.join(codes),scaffold=scaffold)
    with (ROOT/'references.csv').open("w",newline="") as f:
        writer=csv.DictWriter(f,fieldnames=list(next(iter(selected.values()))),lineterminator='\n')
        writer.writeheader()
        writer.writerows(selected[k] for k in sorted(selected))
    (ROOT/'groups.json').write_text(json.dumps(groups,indent=2,sort_keys=True)+'\n')
    print(version,len(rows),len(selected),len(groups))

if __name__=='__main__':
    prepare()
