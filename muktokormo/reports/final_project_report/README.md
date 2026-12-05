# Muktokormo CSE 3200 project report

Open **main.tex** as the root document. Keep the chapter files and the **figures** folder together.

Build with XeLaTeX or Tectonic. With XeLaTeX, compile three times to populate and update the contents, lists and cross-references. Tectonic reruns LaTeX automatically.

~~~sh
tectonic main.tex
~~~

The submitted PDF uses Times New Roman. Build on a machine with that font installed to reproduce the exact typography. The source falls back to TeX Gyre Termes when Times New Roman is unavailable.

The Database Schema subsection in Chapter III uses the four vector PDF diagrams in `figures/`. The editable Draw.io originals are in the repository's `muktokormo/schema/` folder and in the source archive's `schema/` folder.
