/* The P2 insight text. Kept apart from ui.js so it reads like prose
   rather than markup, and so the steps it describes can be traced in
   AGENT_LOG.md. */

const P2_TEXT = `
  A notebook gives me one answer at a time: write a query, read the number, adjust a line,
  run it again. With a coding agent the loop changed. I described what should exist, and the
  agent built a page that computes all ten answers and charts from every row far faster than
  I would have written plotting code by hand. The surprise was the safety net. Asking for a
  reference script beside the site gave me two independent implementations, one in pandas and
  one in the browser, and running <code>node scripts/check_analysis.js</code> compares
  thirty-odd numbers between them. In a notebook I would have trusted the cell I just edited.
  <br><br>
  The agent also made mistakes I had to catch. My first build used a $5,000,000 ceiling for
  Q2, which the assignment asks to answer on all rows, changing which city looked most skewed
  above its median. On Q3, it initially reported rank changes when there were none because it
  compared the two rankings in the wrong order. The subtlest catch was days on market: the
  code claimed to use only rows with both dates, yet accepted rows where the contract date
  preceded the listing date, adding negative day counts until the pandas check surfaced them.
  <br><br>
  I prefer the agent for building and the notebook for judging. When I wanted to verify a
  number, a quick pandas cell was faster to read and trust. When I needed twenty charts
  responding to a grader's own filters, the agent was far ahead. The split I would choose
  again is the agent building the site, a check script holding the answers, and my own eyes
  on anything that looked too neat.
`;
