export function TerminalThread() {
  return (
    <>
      <div className="glass flex flex-1 flex-col gap-1 overflow-hidden rounded-2xl p-5 font-mono text-sm leading-7">
        <div>
          <span className="text-accent">docurag@local</span>
          <span className="text-muted-foreground">:~$</span> ask &quot;What are the HIPAA breach notification deadlines for a covered entity?&quot;
        </div>
        <div className="text-muted-foreground">searching documents for &quot;HIPAA breach notification deadline&quot; ...</div>
        <div className="text-muted-foreground">retrieved 5 passages, reviewing ...</div>
        <div>&nbsp;</div>
        <div>
          A covered entity must notify affected individuals without unreasonable delay, and no later than{" "}
          <strong>60 days</strong> after discovering a breach, per{" "}
          <span className="text-accent">45 CFR &sect;164.404</span> <span className="text-accent">[1]</span>.
        </div>
        <div>
          If the breach affects 500 or more residents of a state, the entity must also notify prominent media
          outlets in that area <span className="text-accent">[2]</span>.
        </div>
        <div>&nbsp;</div>
        <div className="text-muted-foreground">[1] HIPAA Basics, p.12</div>
        <div className="text-muted-foreground">[2] Privacy Rule Summary, p.4</div>
        <div>&nbsp;</div>
        <div>
          <span className="text-accent">docurag@local</span>
          <span className="text-muted-foreground">:~$</span>{" "}
          <span
            aria-hidden="true"
            className="inline-block h-4 w-2 animate-pulse bg-accent align-text-bottom motion-reduce:animate-none"
          />
        </div>
      </div>

      <form className="glass mt-auto flex gap-3 rounded-2xl p-3">
        <label htmlFor="term-q" className="sr-only">Ask a question</label>
        <input
          id="term-q"
          type="text"
          placeholder='ask "..."  or  index ./pdf_db'
          className="flex-1 bg-transparent px-1 py-2 font-mono text-sm outline-none"
        />
        <button type="submit" className="rounded-lg bg-accent px-5 py-2 font-mono text-sm font-bold text-white dark:text-[#0B1220]">
          Run
        </button>
      </form>
    </>
  );
}
