(() => {
	"use strict";
	const scriptURL = document.currentScript?.src || location.href;
	const engineURL = new URL("vendor/rdkit-browser.js", scriptURL).href;
	const elements = ["C", "N", "O", "S", "F", "Cl", "Br", "P"];
	const colors = {
		C: "#b1c8d1",
		O: "#ff8d83",
		N: "#8dabff",
		Cl: "#8de9a0",
		F: "#76e7d5",
		Br: "#e6a578",
		S: "#fad46f",
		P: "#fbb582",
	};
	const svgNS = "http://www.w3.org/2000/svg";
	let enginePromise;
	let activeDialog;

	function loadEngine() {
		if (!enginePromise) {
			enginePromise = (async () => {
				if (!window.PharmaRDKitLoad)
					await new Promise((resolve, reject) => {
						const script = document.createElement("script");
						script.src = engineURL;
						script.onload = resolve;
						script.onerror = () => {
							script.remove();
							reject(new Error("The offline chemistry engine could not load."));
						};
						document.head.append(script);
					});
				const rd = await window.PharmaRDKitLoad();
				rd.disable_logging();
				return rd;
			})().catch((error) => {
				enginePromise = null;
				throw error;
			});
		}
		return enginePromise;
	}

	// Keep the MDL records intact so atom replacements retain unrelated charges,
	// isotope labels, wedge bonds and stereochemistry on other atoms.
	function readBlock(text) {
		const lines = text.split(/\r?\n/);
		const count = lines.findIndex((line) => line.includes("V2000"));
		if (count < 0)
			throw new Error("This structure is too large for the graphical editor.");
		const atomCount = Number(lines[count].slice(0, 3)),
			bondCount = Number(lines[count].slice(3, 6));
		const atoms = lines.slice(count + 1, count + 1 + atomCount);
		const bonds = lines.slice(
			count + 1 + atomCount,
			count + 1 + atomCount + bondCount,
		);
		const extra = lines
			.slice(count + 1 + atomCount + bondCount)
			.filter((line) => line && line !== "M  END");
		return {
			header: lines.slice(0, count),
			countLine: lines[count],
			atoms,
			bonds,
			extra,
		};
	}
	const field = (number) => String(number).padStart(3, " ");
	const atomName = (line) => line.slice(31, 34).trim();
	const atomPoint = (line) => [
		Number(line.slice(0, 10)),
		Number(line.slice(10, 20)),
	];
	const edge = (line) => [
		Number(line.slice(0, 3)) - 1,
		Number(line.slice(3, 6)) - 1,
		Number(line.slice(6, 9)),
	];
	const bondLine = (i, j, order, rest = "  0") =>
		field(i + 1) + field(j + 1) + field(order) + rest;
	function writeBlock(block) {
		const counts =
			field(block.atoms.length) +
			field(block.bonds.length) +
			block.countLine.slice(6);
		return [
			...block.header,
			counts,
			...block.atoms,
			...block.bonds,
			...block.extra,
			"M  END",
			"",
		].join("\n");
	}
	function removeAtom(block, index) {
		if (block.atoms.length === 1)
			throw new Error("Keep at least one atom in the structure.");
		if (block.extra.some((line) => !/^M  (CHG|ISO|RAD)\b/.test(line))) {
			throw new Error("Use SMILES to edit this annotated structure.");
		}
		block.atoms.splice(index, 1);
		block.bonds = block.bonds.flatMap((line) => {
			const [a, b, order] = edge(line);
			return a === index || b === index
				? []
				: [bondLine(a - (a > index), b - (b > index), order, line.slice(9))];
		});
		block.extra = block.extra.flatMap((line) => {
			const fields = line.slice(9).trim().split(/\s+/).map(Number),
				pairs = [];
			for (let i = 0; i < fields.length; i += 2) {
				const atom = fields[i] - 1;
				if (atom !== index)
					pairs.push([atom + 1 - (atom > index), fields[i + 1]]);
			}
			return pairs.length
				? [
						line.slice(0, 6) +
							field(pairs.length) +
							pairs.map(([a, v]) => " " + field(a) + " " + field(v)).join(""),
					]
				: [];
		});
	}
	function attachAtom(block, index, symbol) {
		const [x, y] = atomPoint(block.atoms[index]);
		const angles = block.bonds
			.map(edge)
			.filter(([a, b]) => a === index || b === index)
			.map(([a, b]) => atomPoint(block.atoms[a === index ? b : a]))
			.map(
				([px, py]) =>
					(Math.atan2(py - y, px - x) + 2 * Math.PI) % (2 * Math.PI),
			)
			.sort((a, b) => a - b);
		let angle = Math.PI / 6;
		if (angles.length) {
			let largestGap = 0;
			angles.forEach((start, i) => {
				const next =
					i + 1 < angles.length ? angles[i + 1] : angles[0] + 2 * Math.PI;
				if (next - start > largestGap) {
					largestGap = next - start;
					angle = start + largestGap / 2;
				}
			});
		}
		const pos = (value) => value.toFixed(4).padStart(10, " ");
		block.atoms.push(
			pos(x + 1.5 * Math.cos(angle)) +
				pos(y + 1.5 * Math.sin(angle)) +
				pos(0) +
				" " +
				symbol.padEnd(3, " ") +
				" 0  0  0  0  0  0  0  0  0  0  0  0",
		);
		block.bonds.push(bondLine(index, block.atoms.length - 1, 1));
	}

	let queries;
	function getQueries(rd) {
		if (queries) return queries;
		const refs = window.PharmaChemRefs;
		const query = (pattern) => {
			const mol = rd.get_qmol(pattern);
			if (!mol)
				throw new Error("A packaged reference pattern could not be loaded.");
			return mol;
		};
		queries = {
			acceptors: refs.acceptors.map(query),
			alerts: refs.alerts.map(query),
			aliphatic: query(refs.aliphatic),
			pains: refs.pains.map(([name, pattern]) => [name, query(pattern)]),
		};
		return queries;
	}
	function getMatches(mol, q) {
		const hits = JSON.parse(mol.get_substruct_matches(q));
		return Array.isArray(hits) ? hits : [];
	}
	function ringCountAfterDeletion(graph, matches) {
		const removed = new Set(matches.flatMap((hit) => hit.atoms));
		const links = graph.atoms.map(() => []);
		let edges = 0;
		for (const {
			atoms: [a, b],
		} of graph.bonds) {
			if (removed.has(a) || removed.has(b)) continue;
			links[a].push(b);
			links[b].push(a);
			edges++;
		}
		const seen = new Set(removed);
		let parts = 0;
		links.forEach((_, atom) => {
			if (seen.has(atom)) return;
			parts++;
			seen.add(atom);
			const stack = [atom];
			while (stack.length) {
				for (const neighbor of links[stack.pop()]) {
					if (!seen.has(neighbor)) {
						seen.add(neighbor);
						stack.push(neighbor);
					}
				}
			}
		});
		return edges - (links.length - removed.size) + parts;
	}
	function calculateQED(mol, graph, d, catalog) {
		const refs = window.PharmaChemRefs;
		const hba = catalog.acceptors.reduce(
			(sum, q) => sum + getMatches(mol, q).length,
			0,
		);
		const alerts = catalog.alerts.filter(
			(q) => mol.get_substruct_match(q) !== "{}",
		).length;
		const rings = ringCountAfterDeletion(
			graph,
			getMatches(mol, catalog.aliphatic),
		);
		const props = [
			d.amw,
			d.CrippenClogP,
			hba,
			d.NumHBD,
			d.tpsa,
			d.NumRotatableBonds,
			rings,
			alerts,
		];
		const total = props.reduce((sum, x, i) => {
			const [a, b, c, spread, e, f, max] = refs.params[i];
			const l = 1 + Math.exp(-(x - c + spread / 2) / e),
				r = 1 + Math.exp(-(x - c - spread / 2) / f);
			return (
				sum + refs.weights[i] * Math.log((a + (b / l) * (1 - 1 / r)) / max)
			);
		}, 0);
		return Math.exp(total / refs.weights.reduce((a, b) => a + b, 0));
	}
	function molecularFormula(graph, symbols) {
		const counts = new Map();
		let charge = 0;
		const add = (key, n) => counts.set(key, (counts.get(key) || 0) + n);
		graph.atoms.forEach((atom, i) => {
			add(symbols[i], 1);
			if (atom.impHs) add("H", atom.impHs);
			charge += atom.chg || 0;
		});
		const priority = (k) =>
			counts.has("C") && k === "C" ? 0 : counts.has("C") && k === "H" ? 1 : 2;
		const formula = [...counts]
			.sort(([a], [b]) => priority(a) - priority(b) || a.localeCompare(b))
			.map(([s, n]) => s + (n === 1 ? "" : n))
			.join("");
		return (
			formula +
			(charge
				? (charge > 0 ? "+" : "-") +
					(Math.abs(charge) > 1 ? Math.abs(charge) : "")
				: "")
		);
	}
	function fingerprints(mol) {
		const bitmap = mol.get_morgan_fp('{"radius":2,"nBits":2048}'),
			indices = [];
		for (let i = 0; i < bitmap.length; i++)
			if (bitmap[i] === "1") indices.push(i);
		return indices;
	}
	function similarity(a, b) {
		const left = new Set(a);
		const common = b.filter((bit) => left.has(bit)).length;
		const union = left.size + b.length - common;
		return union ? common / union : 1;
	}
	function recordFromMol(rd, mol, original) {
		const smiles = mol.get_smiles();
		mol.set_new_coords();
		const graph = JSON.parse(mol.get_json()).molecules[0];
		if (graph.atoms.length > 160 || graph.atoms.some((a) => a.z === 0))
			throw new Error("Use up to 160 specified atoms.");
		const block = readBlock(mol.get_molblock());
		const symbols = block.atoms.map(atomName);
		const coordinates = graph.conformers[0].coords;
		const d = JSON.parse(mol.get_descriptors());
		const catalog = getQueries(rd),
			pains = [],
			highlighted = new Set();
		for (const [name, query] of catalog.pains) {
			const hit = JSON.parse(mol.get_substruct_match(query));
			if (hit.atoms?.length) {
				pains.push(name);
				hit.atoms.forEach((atom) => highlighted.add(atom));
			}
		}
		const lip = [
			[d.amw > 500, "MW > 500 Da"],
			[d.CrippenClogP > 5, "logP > 5"],
			[d.NumHBD > 5, "HBD > 5"],
			[d.NumHBA > 10, "HBA > 10"],
		];
		const veb = [
			[d.NumRotatableBonds > 10, "Rotatable bonds > 10"],
			[d.tpsa > 140, "TPSA > 140 Å²"],
		];
		const rule = (checks, tolerated) => {
			const violations = checks
				.filter(([failed]) => failed)
				.map(([, label]) => label);
			return { pass: violations.length <= tolerated, violations };
		};
		const svg = mol
			.get_svg_with_highlights(
				JSON.stringify({
					width: 520,
					height: 300,
					clearBackground: false,
					atoms: [...highlighted],
					highlightColour: [0.52, 0.32, 0.15],
					addStereoAnnotation: true,
				}),
			)
			.replaceAll("#000000", "#b5cbd1")
			.replaceAll("#0000FF", "#8dabff")
			.replaceAll("#FF0000", "#ff8d83")
			.replaceAll("#00CC00", "#8de9a0");
		const fp = fingerprints(mol);
		return {
			id: "edit-" + smiles,
			sourceId: original?.id,
			name: (original?.name || "Molecule") + " edit",
			category: "Edited structure",
			cid: null,
			smiles,
			formula: molecularFormula(graph, symbols),
			mw: d.amw,
			logp: d.CrippenClogP,
			tpsa: d.tpsa,
			hbd: d.NumHBD,
			hba: d.NumHBA,
			rotors: d.NumRotatableBonds,
			rings: d.NumRings,
			heavy: d.NumHeavyAtoms,
			qed: calculateQED(mol, graph, d, catalog),
			lipinski: rule(lip, 1),
			veber: rule(veb, 0),
			pains,
			fp,
			svg,
			geometry: "2D",
			dimension: 2,
			atoms: symbols.map((e, i) => ({
				e,
				x: coordinates[i][0],
				y: coordinates[i][1],
				z: 0,
			})),
			bonds: graph.bonds.map((b) => [b.atoms[0], b.atoms[1], b.bo || 1]),
			rdkitVersion: rd.version(),
		};
	}

	const svgElement = (tag, attrs) => {
		const element = document.createElementNS(svgNS, tag);
		Object.entries(attrs).forEach(([key, value]) =>
			element.setAttribute(key, String(value)),
		);
		return element;
	};
	function diagram(canvas, block, graph, mode, picked, onAtom, onBond) {
		canvas.replaceChildren();
		if (!block) return;
		const svg = svgElement("svg", {
			viewBox: "0 0 590 275",
			role: "group",
			"aria-label": "Editable molecular structure",
		});
		const pts = block.atoms.map(atomPoint);
		const minX = Math.min(...pts.map((p) => p[0])),
			maxX = Math.max(...pts.map((p) => p[0]));
		const minY = Math.min(...pts.map((p) => p[1])),
			maxY = Math.max(...pts.map((p) => p[1]));
		const scale = Math.min(
			54,
			494 / Math.max(1, maxX - minX),
			207 / Math.max(1, maxY - minY),
		);
		const p = pts.map(([x, y]) => [
			295 + (x - (maxX + minX) / 2) * scale,
			137.5 - (y - (maxY + minY) / 2) * scale,
		]);
		const radius = Math.max(8, Math.min(16, scale * 0.31));
		const activate = (node, fn, enabled) => {
			if (!enabled) return;
			node.setAttribute("tabindex", "0");
			node.setAttribute("role", "button");
			node.addEventListener("click", fn);
			node.addEventListener("keydown", (e) => {
				if (e.key === "Enter" || e.key === " ") {
					e.preventDefault();
					fn();
				}
			});
		};
		block.bonds.forEach((line, i) => {
			const [a, b, order] = edge(line),
				[x1, y1] = p[a],
				[x2, y2] = p[b],
				dx = x2 - x1,
				dy = y2 - y1,
				len = Math.hypot(dx, dy) || 1;
			const style = Number(line.slice(9, 12));
			const g = svgElement("g", {
				class: "pc-ed-bond",
				"aria-label": "Bond " + (i + 1) + ", order " + order,
			});
			if (order === 1 && (style === 1 || style === 6)) {
				if (style === 1)
					g.append(
						svgElement("polygon", {
							points:
								x1 +
								"," +
								y1 +
								" " +
								(x2 - (dy * 4) / len) +
								"," +
								(y2 + (dx * 4) / len) +
								" " +
								(x2 + (dy * 4) / len) +
								"," +
								(y2 - (dx * 4) / len),
							fill: "#9db7c0",
						}),
					);
				else
					for (let step = 1; step < 8; step++) {
						const f = step / 8,
							px = x1 + dx * f,
							py = y1 + dy * f,
							ox = (-dy * 4 * f) / len,
							oy = (dx * 4 * f) / len;
						g.append(
							svgElement("line", {
								x1: px - ox,
								y1: py - oy,
								x2: px + ox,
								y2: py + oy,
								class: "pc-ed-line",
							}),
						);
					}
			} else {
				const offsets =
					order === 2 ? [-2.4, 2.4] : order === 3 ? [-4.2, 0, 4.2] : [0];
				offsets.forEach((off) => {
					const ox = (-dy * off) / len,
						oy = (dx * off) / len;
					g.append(
						svgElement("line", {
							x1: x1 + ox,
							y1: y1 + oy,
							x2: x2 + ox,
							y2: y2 + oy,
							class: "pc-ed-line",
						}),
					);
				});
			}
			const hit = svgElement("line", {
				x1,
				y1,
				x2,
				y2,
				class: "pc-ed-bond-hit",
			});
			g.append(hit);
			activate(g, () => onBond(i), mode === "bond");
			svg.append(g);
		});
		block.atoms.forEach((line, i) => {
			const [x, y] = p[i],
				symbol = atomName(line),
				a = graph?.atoms?.[i];
			const h =
				symbol !== "C" && symbol !== "H" && a?.impHs > 0
					? "H" + (a.impHs > 1 ? a.impHs : "")
					: "";
			const c = a?.chg
				? (Math.abs(a.chg) > 1 ? Math.abs(a.chg) : "") + (a.chg > 0 ? "+" : "−")
				: "";
			const title = (a?.isotope || "") + symbol + h + c;
			const g = svgElement("g", {
				transform: "translate(" + x + " " + y + ")",
				class: "pc-ed-atom" + (picked === i ? " chosen" : ""),
				"aria-label": "Atom " + (i + 1) + ", " + title,
				"data-element": symbol,
				"data-index": i,
			});
			const color = colors[symbol] || "#d7c4f4";
			const fg = svgElement("text", {
				x: 0,
				y: 0,
				fill: color,
				class: "pc-ed-symbol",
				"font-size": Math.max(10, Math.min(17, scale * 0.32)),
			});
			fg.textContent = title;
			const halo = svgElement("circle", { r: radius + 3, class: "pc-ed-halo" });
			g.append(halo, fg);
			activate(g, () => onAtom(i), mode !== "bond");
			svg.append(g);
		});
		canvas.append(svg);
	}

	function open({ record, onResult }) {
		if (!record?.smiles) return;
		if (activeDialog) activeDialog.close();
		const dialog = document.createElement("dialog");
		activeDialog = dialog;
		dialog.className = "pc-editor";
		dialog.setAttribute("aria-labelledby", "pc-editor-title");
		dialog.innerHTML = `
      <header class="pc-ed-header"><div><p class="pc-ed-kicker"></p><h2 id="pc-editor-title">Structure editor</h2></div>
      <button type="button" class="pc-ed-x" data-ed="close" aria-label="Close structure editor">×</button></header>
      <div class="pc-ed-body"><section class="pc-ed-left"><div class="pc-ed-surface">
      <div class="pc-ed-stage-head"><span>2D structure</span><button type="button" data-ed="undo" disabled>↶ Undo</button></div>
      <div class="pc-ed-diagram"></div><div class="pc-ed-hint">Starting chemistry engine…</div></div>
      <label class="pc-ed-smiles">SMILES<textarea aria-label="SMILES" maxlength="1600" rows="2" spellcheck="false" autocapitalize="off" autocomplete="off"></textarea></label>
      <div class="pc-ed-validation" role="status" aria-live="polite"></div></section>
      <aside class="pc-ed-right"><fieldset><legend>Edit tool</legend><div class="pc-ed-tools">
      <button type="button" data-mode="replace">Replace atom</button><button type="button" data-mode="attach">Attach atom</button>
      <button type="button" data-mode="remove">Remove atom</button><button type="button" data-mode="bond">Bond order</button>
      </div></fieldset><fieldset class="pc-ed-palette"><legend>Element</legend><div class="pc-ed-elements"></div></fieldset>
      <fieldset class="pc-ed-order" hidden><legend>Bond order</legend><div class="pc-ed-tools"><button type="button" data-order="1">Single</button><button type="button" data-order="2">Double</button><button type="button" data-order="3">Triple</button></div></fieldset>
      <div class="pc-ed-props"><div><span>Formula</span><b data-val="formula">—</b></div><div><span>Mass</span><b data-val="mw">—</b></div><div><span>Crippen logP</span><b data-val="logp">—</b></div><div><span>TPSA</span><b data-val="tpsa">—</b></div></div>
      </aside></div>
      <footer class="pc-ed-footer"><button type="button" class="pc-ed-reset" data-ed="reset">Restore original</button>
      <button type="button" class="pc-ed-apply" data-ed="apply" disabled>Apply &amp; compare <span aria-hidden="true">↗</span></button></footer>`;
		const find = (selector) => dialog.querySelector(selector);
		const text = find("textarea"),
			canvas = find(".pc-ed-diagram"),
			hint = find(".pc-ed-hint"),
			status = find(".pc-ed-validation");
		const apply = find('[data-ed="apply"]'),
			undo = find('[data-ed="undo"]');
		const history = [];
		let rd,
			block,
			graph,
			validMol,
			lastCanonical,
			originalCanonical,
			sourceText,
			cache;
		let mode = "replace",
			selected = "Cl",
			order = 1,
			picked = -1,
			valid = false,
			timer,
			revision = 0,
			applying = false;
		const report = (message, error = false) => {
			status.textContent = message;
			status.classList.toggle("error", error);
		};
		function updateProps(data) {
			for (const [key, format] of Object.entries({
				formula: (v) => v,
				mw: (v) => v.toFixed(2) + " Da",
				logp: (v) => v.toFixed(2),
				tpsa: (v) => v.toFixed(2) + " Å²",
			})) {
				find('[data-val="' + key + '"]').textContent = data
					? format(data[key])
					: "—";
			}
		}
		const buttons = () => {
			apply.disabled =
				!valid ||
				!lastCanonical ||
				lastCanonical === originalCanonical ||
				applying;
			undo.disabled = !history.length || applying;
		};
		function draw() {
			dialog
				.querySelectorAll("[data-mode]")
				.forEach((b) =>
					b.setAttribute("aria-pressed", b.dataset.mode === mode),
				);
			dialog
				.querySelectorAll("[data-element-button]")
				.forEach((b) =>
					b.setAttribute("aria-pressed", b.dataset.elementButton === selected),
				);
			dialog
				.querySelectorAll("[data-order]")
				.forEach((b) =>
					b.setAttribute("aria-pressed", Number(b.dataset.order) === order),
				);
			find(".pc-ed-palette").hidden = mode === "bond" || mode === "remove";
			find(".pc-ed-order").hidden = mode !== "bond";
			hint.textContent = {
				replace: "Choose an atom to replace with " + selected + ".",
				attach: "Choose an atom to attach " + selected + " by a single bond.",
				remove: "Choose the atom to remove, together with its bonds.",
				bond: "Choose a bond to set its order.",
			}[mode];
			diagram(canvas, block, graph, mode, picked, editAtom, editBond);
		}
		function stash() {
			if (!sourceText || history.at(-1) === sourceText) return;
			history.push(sourceText);
			if (history.length > 50) history.shift();
		}
		function validate(input, origin, remember = true) {
			if (!rd || applying) return;
			revision++;
			cache = null;
			if (remember) stash();
			sourceText = input;
			if (validMol) {
				validMol.delete();
				validMol = null;
			}
			valid = false;
			lastCanonical = null;
			try {
				if (!input.trim())
					throw new Error("Enter a structure to calculate its properties.");
				if (input.length > 24000)
					throw new Error("The structure exceeds the editor size limit.");
				const mol = rd.get_mol(input);
				if (!mol || !mol.is_valid()) {
					mol?.delete();
					throw new Error(
						"Invalid structure. Check atom valence, bonds or SMILES syntax.",
					);
				}
				validMol = mol;
				if (mol.get_num_atoms() > 160)
					throw new Error("Use up to 160 specified atoms.");
				if (origin !== "diagram") mol.set_new_coords();
				const nextBlock = readBlock(mol.get_molblock());
				const nextGraph = JSON.parse(mol.get_json()).molecules[0];
				if (nextGraph.atoms.some((a) => a.z === 0))
					throw new Error("Choose an element for each atom.");
				block = nextBlock;
				graph = nextGraph;
				lastCanonical = mol.get_smiles();
				if (origin !== "text") text.value = lastCanonical;
				if (origin === "initial") originalCanonical = lastCanonical;
				if (origin !== "diagram") picked = -1;
				const d = JSON.parse(mol.get_descriptors());
				updateProps({
					formula: molecularFormula(graph, block.atoms.map(atomName)),
					mw: d.amw,
					logp: d.CrippenClogP,
					tpsa: d.tpsa,
				});
				valid = true;
				report("Valid structure · " + d.NumHeavyAtoms + " heavy atoms");
			} catch (e) {
				if (validMol) {
					validMol.delete();
					validMol = null;
				}
				if (origin === "diagram") {
					block = readBlock(input);
					graph = null;
					text.value = "";
				} else {
					block = null;
					graph = null;
				}
				updateProps(null);
				report(e.message || "Unable to read this structure.", true);
			}
			draw();
			buttons();
		}
		function editAtom(index) {
			if (!block || applying) return;
			clearTimeout(timer);
			picked = index;
			try {
				const next = readBlock(writeBlock(block));
				if (mode === "replace") {
					const line = next.atoms[index];
					if (atomName(line) === selected) return;
					next.atoms[index] =
						line.slice(0, 31) + selected.padEnd(3, " ") + line.slice(34);
				} else if (mode === "attach") attachAtom(next, index, selected);
				else if (mode === "remove") {
					removeAtom(next, index);
					picked = -1;
				} else return;
				validate(writeBlock(next), "diagram");
			} catch (e) {
				report(e.message, true);
			}
		}
		function editBond(index) {
			if (mode !== "bond" || !block || applying) return;
			clearTimeout(timer);
			const next = readBlock(writeBlock(block)),
				[a, b, previous] = edge(next.bonds[index]);
			if (previous === order) return;
			next.bonds[index] = bondLine(a, b, order);
			picked = -1;
			validate(writeBlock(next), "diagram");
		}
		elements.forEach((e) => {
			const button = document.createElement("button");
			button.type = "button";
			button.dataset.elementButton = e;
			button.style.setProperty("--ed-element", colors[e]);
			button.textContent = e;
			button.title = "Select " + e;
			find(".pc-ed-elements").append(button);
		});
		find(".pc-ed-kicker").textContent = record.name;
		text.value = record.smiles;
		text.disabled = true;
		dialog.addEventListener("click", async (event) => {
			const button = event.target.closest("button");
			if (!button) return;
			if (button.dataset.ed === "close") {
				dialog.close();
				return;
			}
			if (!rd || applying) return;
			if (button.dataset.mode) {
				mode = button.dataset.mode;
				draw();
			}
			if (button.dataset.order) {
				order = Number(button.dataset.order);
				draw();
			}
			if (button.dataset.elementButton) {
				selected = button.dataset.elementButton;
				draw();
			}
			if (button.dataset.ed === "undo" && history.length) {
				clearTimeout(timer);
				validate(history.pop(), "undo", false);
			}
			if (button.dataset.ed === "reset") {
				clearTimeout(timer);
				validate(record.smiles, "initial");
			}
			if (button === apply && validMol && valid) {
				applying = true;
				buttons();
				text.disabled = true;
				report("Calculating comparison…");
				const requestRevision = revision;
				try {
					const data = window.PHARMA_DATA || {},
						known = [...(data.variants || []), ...(data.drugs || [])];
					if (!cache) {
						for (const entry of known) {
							if (entry.smiles === lastCanonical) {
								cache = entry;
								break;
							}
							const probe = rd.get_mol(entry.smiles);
							if (probe) {
								const same = probe.get_smiles() === lastCanonical;
								probe.delete();
								if (same) {
									cache = entry;
									break;
								}
							}
						}
					}
					if (!cache && ["http:", "https:"].includes(location.protocol)) {
						const controller = new AbortController(),
							timeout = setTimeout(() => controller.abort(), 2600);
						try {
							const response = await fetch(new URL("api/analyze", scriptURL), {
								method: "POST",
								headers: { "Content-Type": "application/json" },
								body: JSON.stringify({ smiles: lastCanonical }),
								signal: controller.signal,
							});
							if (
								response.ok &&
								(response.headers.get("Content-Type") || "").includes(
									"application/json",
								)
							) {
								const analysis = await response.json();
								if (
									Array.isArray(analysis.fp) &&
									analysis.formula &&
									Array.isArray(analysis.atoms) &&
									analysis.atoms.length
								)
									cache = analysis;
							}
						} catch {
						} finally {
							clearTimeout(timeout);
						}
					}
					if (!dialog.open || revision !== requestRevision) return;
					const modified = cache || recordFromMol(rd, validMol, record);
					let baseFP = record.fp;
					if (!baseFP) {
						const base = rd.get_mol(record.smiles);
						try {
							baseFP = fingerprints(base);
						} finally {
							base.delete();
						}
					}
					const result = {
						original: record,
						modified,
						similarity: similarity(baseFP, modified.fp),
						source: "editor",
					};
					if (onResult) await onResult(result);
					dialog.close();
				} catch (e) {
					report(e.message || "Comparison failed. Try a different edit.", true);
				} finally {
					applying = false;
					text.disabled = false;
					buttons();
				}
			}
		});
		text.addEventListener("input", () => {
			clearTimeout(timer);
			valid = false;
			buttons();
			report("Checking SMILES…");
			timer = setTimeout(() => validate(text.value, "text"), 220);
		});
		dialog.addEventListener(
			"close",
			() => {
				clearTimeout(timer);
				revision++;
				if (validMol) {
					validMol.delete();
					validMol = null;
				}
				if (activeDialog === dialog) activeDialog = null;
				dialog.remove();
			},
			{ once: true },
		);
		document.body.append(dialog);
		dialog.showModal();
		loadEngine()
			.then((module) => {
				if (!dialog.open) return;
				rd = module;
				text.disabled = false;
				validate(record.smiles, "initial", false);
			})
			.catch((e) => {
				if (dialog.open) report(e.message, true);
			});
		return dialog;
	}
	window.PharmaEditor = { open, loadEngine, recordFromMol };
})();
