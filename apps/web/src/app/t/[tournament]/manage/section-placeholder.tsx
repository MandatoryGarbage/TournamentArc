/** An empty staff section, until its own ticket fills it in. */
export function SectionPlaceholder({ title }: { title: string }) {
  return (
    <section>
      <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
      <p className="mt-2 text-sm text-muted-foreground">Nothing here yet.</p>
    </section>
  );
}
