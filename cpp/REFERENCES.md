# CV skill references used for this project

All links from the request. GitHub-hosted sources were pulled with the
`gh` CLI (GitHub API) during development; the techniques actually applied
are listed next to each. Non-GitHub hosts are network-restricted in this
sandbox and are recorded honestly as not retrieved.

## Applied sources (fetched successfully)

| # | Source | How accessed | Applied in this project |
| --- | --- | --- | --- |
| 1 | [aeren23/image-processing-skills](https://github.com/aeren23/image-processing-skills) (tree + README + skills 04, 05) | `gh api repos/…/contents/…` | **Morphology**: structuring element must be larger than the noise, smaller than the object → 3×3 open, 5×5 close, in that order. **Contour analysis**: `findContours` needs binary white-on-black input (skin mask already is; clone defensively), best-contour selection, defect-based shape reasoning |
| 2 | [Mindrally/skills — computer-vision-opencv/SKILL.md](https://raw.githubusercontent.com/Mindrally/skills/HEAD/computer-vision-opencv/SKILL.md) | fetched via `api.github.com` (raw host not reachable) | Performance discipline: no per-frame heap churn in hot paths where avoidable, EMA smoothing of unstable signals, validate inputs (empty-frame guards), explicit error paths on capture open failure |
| 3 | [borghei/Claude-Skills — senior-computer-vision](https://github.com/borghei/Claude-Skills/blob/main/engineering/senior-computer-vision/SKILL.md) | `gh api` | Production-target framing: measure **FPS/latency** as a first-class output (HUD FPS + JSON `fps` field); pipeline architecture chosen for the deployment target (CPU-only, real-time, no GPU) |
| 4 | [alirezarezvani/claude-skills — senior-computer-vision](https://github.com/alirezarezvani/claude-skills/blob/main/engineering-team/skills/senior-computer-vision/SKILL.md) | `gh api` | Verification-first structure (separable stages, testable units), CPU-friendly classical detection (HOG) instead of heavyweight DNN for the default path |
| 5 | [rohitg00/awesome-claude-code-toolkit — computer-vision-engineer](https://github.com/rohitg00/awesome-claude-code-toolkit/blob/main/agents/data-ai/computer-vision-engineer.md) | `gh api` | Process gates: every change ships with build + test evidence (CI workflow enforces compile → unit tests → end-to-end selftest) |
| 6 | [ruvnet/ruv-FANN — opencv/SKILL.md](https://github.com/ruvnet/ruv-FANN/blob/main/plugins/ruv-fann/skills/opencv/SKILL.md) | `gh api` | "Pixel-level expectations" → tests assert concrete numbers (finger counts, hold times, charge values) instead of vague checks |
| 7 | [davila7/claude-code-templates — senior-computer-vision](https://github.com/davila7/claude-code-templates/blob/main/cli-tool/components/skills/development/senior-computer-vision/SKILL.md) | `gh api` | Quick-start layout of the project (README table, run modes, explicit status table) |
| 8 | [leomrocha/3d-cad-modeling — cad-opencv-setup](https://github.com/leomrocha/3d-cad-modeling/blob/master/skills/cad-opencv-setup/SKILL.md) | `gh api` | Dependency setup path: apt `libopencv-dev` + CMake `find_package(OpenCV)` with graceful degradation when absent |
| 9 | [votecoffee/OpenCVDataflowGUI — opencv-dataflow-plugins](https://github.com/votecoffee/OpenCVDataflowGUI/blob/main/skills/opencv-dataflow-plugins/SKILL.md) | `gh api` | Modular "node-per-stage" pipeline split: `skin → hand → person → control` as independent headers composable in `main.cpp` |
| 10 | [ECNU-ICALK/AutoSkill — opencv-image-processing-with-library-constraints](https://github.com/ECNU-ICALK/AutoSkill/blob/main/SkillBank/ConvSkill/english_gpt4_8_GLM4.7/opencv-image-processing-with-library-constraints/SKILL.md) | `gh api` | Library-constraint discipline: OpenCV-only implementation, no exotic add-ons, standard API signatures that build on stock `libopencv-dev` |

## Not retrievable from this environment

These hosts are outside the sandbox network allowlist (only `github.com`,
`api.github.com`, `codeload.github.com`, npm and PyPI are reachable), so
the pages could not be fetched — recorded here rather than guessed:

| Source | Status |
| --- | --- |
| [skillsdirectory.com — comeonoliver-opencv](https://www.skillsdirectory.com/skills/comeonoliver-opencv) | not retrieved (connection blocked) |
| [skillsdirectory.com — majiayu000-ffmpeg-opencv-integration](https://www.skillsdirectory.com/skills/majiayu000-ffmpeg-opencv-integration) | not retrieved (connection blocked) |
| [mcpmarket.com — opencv-computer-vision-1](https://mcpmarket.com/tools/skills/opencv-computer-vision-1) | not retrieved (connection blocked) |
| [imutechz.in — mindrally opencv skill mirror](https://imutechz.in/agents/mindrally-skills-computer-vision-opencv) | not retrieved (connection blocked); the canonical Mindrally skill **was** fetched from GitHub (row 2) |
| [skillsdirectory.com](http://skillsdirectory.com) (index) | not retrieved (connection blocked) |

## Verification of this document

- Rows 1–10: files fetched during development with `gh api` (10/10 GitHub
  URLs succeeded; the `davila7` URL's repo name was corrected to
  `claude-code-templates`).
- Blockeds: `curl` to skillsdirectory.com returned connection failure
  (000), consistent with the sandbox egress allowlist.
