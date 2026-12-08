# Changelog

## 1.0.1

Layout fixes for flows with several branches that rejoin the main row.

### Fixed

- **A branch no longer goes down past something its line runs through.** When the spot straight below a decision was
  taken, the branch moved further down without checking the line to it. That line could run through an activity in
  between, such as the activity on the true outcome of an earlier branch. Spots the line can reach freely now come
  first, so the branch goes up when no such spot exists below.
- **Long curved lines no longer cut through the activity before a merge.** Studio Pro draws a line with one bend as a
  curve. On a long line, that curve started turning far before the corner. The fixer planned with a right angle, so a
  line rising into a merge could clip the corner of the activity next to it. Lines are now planned as the curve
  Studio Pro draws, and curves follow their corner closely.
- **Lines no longer cross each other where a branch can move out of the way.** A long line back into a merge could
  cross the vertical line of another decision's branch. The branch the line comes from now moves down a row at a time,
  or flips to straight above its decision. Of those spots, it takes the one where the fewest lines cross, run through
  or run close past objects. On a tie it takes the shortest arrow, and down when that is as short. The arrow into a
  branch moved this way is longer than the arrow length, and the check reports that.
- **A U-turn no longer runs right along another line.** It now takes the other side (over instead of under, or the
  reverse) when a line runs within an arrow length of it, not only when a line crosses it. It also picks its side by
  the final shape of the other lines.
