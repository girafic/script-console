# Community scripts

Scripts that Script Console users share. In the plugin: ☰ › Community ›
*Browse…* lists them; read one, open it in the editor, or keep it in My
scripts.

## Share a script

1. One script a file, `.js` or `.ts`, named like what it does:
   `word-count.js`.
2. Start it with a comment that says what it does; its first sentence is
   the description in the list. Add a name and yourself if you like:

   ```js
   // Counts the words of the selected texts, for copy reviews.
   // @name Word count
   // @author your-github-name
   ```

3. Keep it to the plugin API and Script Console's helpers. No tokens,
   passwords or private addresses in the code: ask for them with
   `prompt(…, null, { secret: true })`.
4. Open a pull request. Scripts here are under the repository's licence
   (MPL-2.0).
