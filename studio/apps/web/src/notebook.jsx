import React, { useRef, useState } from "react";
import { BookOpen, FlaskConical, LogIn, LogOut } from "lucide-react";
import { Btn, Marker } from "./visual";
export function Notebook({
	local,
	remote,
	user,
	connected,
	auth,
	logout,
	open,
	studio,
}) {
	return (
		<>
			<div className="pagehead">
				<div>
					<Marker>EXPERIMENT HISTORY</Marker>
					<h1>
						Lab notebook<span className="punct">.</span>
					</h1>
				</div>
				{user ? (
					<Btn onClick={logout}>
						<LogOut />
						Sign out
					</Btn>
				) : connected ? (
					<Btn onClick={auth}>
						<LogIn />
						Sign in
					</Btn>
				) : (
					<span className="engine">Browser storage</span>
				)}
			</div>
			{user && (
				<section className="project">
					<h2>Account projects</h2>
					<p className="note">{user.email} · Saved on the project server</p>
					{remote.length ? (
						remote.map((p) => (
							<button
								key={p.id}
								className="notecard"
								onClick={() => open(p, true)}
							>
								<div>
									<strong>{p.name}</strong>
									<small>
										{p.revisionCount}{" "}
										{p.revisionCount === 1 ? "revision" : "revisions"}
									</small>
								</div>
								<BookOpen size={17} />
							</button>
						))
					) : (
						<p className="note">
							Save a comparison to create your first account project.
						</p>
					)}
				</section>
			)}
			{local.length ? (
				<section className="project">
					<h2>On this device</h2>
					{local.map((p) => (
						<button
							key={p.id}
							className="notecard"
							onClick={() => open(p, false)}
						>
							<div>
								<strong>{p.name}</strong>
								<small>
									{p.revisions.length}{" "}
									{p.revisions.length === 1 ? "revision" : "revisions"} ·{" "}
									{new Date(p.revisions.at(-1).createdAt).toLocaleString()}
								</small>
							</div>
							<BookOpen size={17} />
						</button>
					))}
				</section>
			) : (
				!user && (
					<div className="empty">
						<FlaskConical size={30} />
						<h2>Your first experiment goes here</h2>
						<p>
							Compare two structures in the studio, then save the result to your
							notebook.
						</p>
						<Btn kind="plain" onClick={studio}>
							Open studio
						</Btn>
					</div>
				)
			)}
		</>
	);
}
export function AuthForm({ onSuccess }) {
	const [register, setRegister] = useState(false),
		[busy, setBusy] = useState(false),
		[error, setError] = useState("");
	return (
		<form
			onSubmit={async (e) => {
				e.preventDefault();
				const data = new FormData(e.currentTarget);
				setBusy(true);
				setError("");
				try {
					await onSuccess(register ? "register" : "login", {
						email: data.get("email"),
						password: data.get("password"),
					});
				} catch (e) {
					setError(e.message);
				} finally {
					setBusy(false);
				}
			}}
		>
			<p className="note">
				{register
					? "Create an account to save your projects on this server."
					: "Open your saved projects from another browser."}
			</p>
			<label>
				Email
				<input
					className="formfield"
					type="email"
					name="email"
					required
					maxLength="254"
					autoComplete="email"
				/>
			</label>
			<label>
				Password
				<input
					className="formfield"
					type="password"
					name="password"
					required
					minLength={register ? 8 : 1}
					maxLength={256}
					autoComplete={register ? "new-password" : "current-password"}
				/>
			</label>
			{register && <small>Use at least 8 characters.</small>}
			{error && (
				<p role="alert" className="error">
					{error}
				</p>
			)}
			<div className="buttonrow">
				<Btn kind="plain" type="submit" disabled={busy}>
					{register ? "Create account" : "Sign in"}
				</Btn>
				<Btn
					onClick={() => {
						setRegister(!register);
						setError("");
					}}
				>
					{register ? "Use existing account" : "Create an account"}
				</Btn>
			</div>
		</form>
	);
}
export function SaveForm({ projects, current, account, onSave, initialName }) {
	const retry = useRef({ signature: null, requestId: null });
	const [id, setId] = useState(current || ""),
		[name, setName] = useState(initialName),
		[note, setNote] = useState(""),
		[busy, setBusy] = useState(false),
		[error, setError] = useState("");
	return (
		<form
			onSubmit={async (e) => {
				e.preventDefault();
				setError("");
				setBusy(true);
				try {
					const data = { id, name: name.trim(), note: note.trim() };
					const signature = JSON.stringify(data);
					if (retry.current.signature !== signature)
						retry.current = { signature, requestId: crypto.randomUUID() };
					await onSave({ ...data, requestId: retry.current.requestId });
				} catch (e) {
					setError(e.message);
				} finally {
					setBusy(false);
				}
			}}
		>
			<p className="note">
				{account
					? "The revision will be saved to your account."
					: "This notebook stays in this browser on this device."}
			</p>
			<label>
				Project
				<select
					className="formfield"
					value={id}
					onChange={(e) => setId(e.target.value)}
				>
					<option value="">New project</option>
					{projects.map((p) => (
						<option key={p.id} value={p.id}>
							{p.name}
						</option>
					))}
				</select>
			</label>
			{!id && (
				<label>
					Project name
					<input
						className="formfield"
						value={name}
						required
						maxLength={100}
						onChange={(e) => setName(e.target.value)}
					/>
				</label>
			)}
			<label>
				Experiment note
				<textarea
					className="formfield"
					placeholder="What changed in the structure?"
					value={note}
					maxLength={255}
					onChange={(e) => setNote(e.target.value)}
				/>
			</label>
			{error && (
				<p className="error" role="alert">
					{error}
				</p>
			)}
			<Btn kind="plain" type="submit" disabled={busy || (!id && !name.trim())}>
				{busy ? "Saving…" : "Save revision"}
			</Btn>
		</form>
	);
}
