const APP_URL = import.meta.env.VITE_APP_URL ?? 'http://localhost:5173';

export function Landing() {
  return (
    <main className="mx-auto max-w-5xl px-4 py-16 sm:px-8 sm:py-24">
      <h1 className="text-4xl font-semibold tracking-tight sm:text-6xl">PharmaCraft</h1>
      <p className="mt-4 max-w-2xl text-lg text-slate-600 sm:text-xl">
        Build, visualize and analyze pharmaceutical molecules. Start from paracetamol, change a
        group, and see how its properties change.
      </p>
      <a
        href={APP_URL}
        className="mt-8 inline-block rounded bg-slate-900 px-5 py-3 text-white hover:bg-slate-700"
      >
        Open the app (desktop)
      </a>
    </main>
  );
}
