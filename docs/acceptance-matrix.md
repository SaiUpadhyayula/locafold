# Initial implementation acceptance matrix

This increment implements the web foundation and part of the Image Toolkit. A test configured below is not a passing result until executed. PDF functionality, interactive crop, density metadata, device benchmarks, accessibility audit, and native apps remain release work.

| Requirement | Implementation and evidence                                                                         | Outstanding                                                                |
| ----------- | --------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| IMG-01      | Signature/dimension checks and decoded validation; unit checks and disguised-file browser test      | Full EXIF and malformed corpus; device compatibility                       |
| IMG-02      | Measured quality ladder, optional downscaling, strict target status; infeasible target browser test | Refined boundary search and quality calibration                            |
| IMG-03      | Exact pixel dimensions, contain/cover/stretch; independent exported-dimension browser check         | Broader aspect/fit fixture corpus                                          |
| IMG-04      | Millimeter + DPI pixel calculation, 51 mm → 602 px unit check                                       | cm/in and density metadata writers                                         |
| IMG-05      | Percentage crop and exported-pixel browser check                                                    | Interactive handles, repositioning/zoom, aspect presets                    |
| IMG-06      | JPEG/PNG/WebP encoding verification and explicit background color                                   | Transparent-source and unsupported-codec corpus                            |
| IMG-07      | Orientation-aware decode and rotate/flip options                                                    | All eight EXIF orientation fixtures and transformation combinations        |
| IMG-08      | Canvas-only changes, original File never overwritten                                                | Wider content-integrity visual checks                                      |
| APP-01/02   | Source/result preview, actual bytes, dimensions, warnings, download test                            | More image viewers and mobile save behavior                                |
| APP-03      | Worker progress, terminate-on-cancel, reset and typed errors                                        | Real-device cancellation and repeated-job memory evidence                  |
| APP-04      | Responsive layouts; viewport overflow browser check                                                 | Touch interaction and accessibility audit                                  |
| APP-05      | Explicit production asset precache; offline reload/process and cache inspection test                | Partial installation, eviction and update lifecycle tests                  |
| APP-06/07   | No accounts/services; request method/body/origin/path assertions                                    | Production CSP checks and broader markers/header inspection                |
| PDF-01–07   | Planned UI with no active processing controls                                                       | PDF dependencies, feature inspection, preservation gates, all P0 workflows |

The initial browser suite runs Chromium, Firefox and WebKit in GitHub Actions. Physical device testing is still required. The first setup session passed unit tests, type-check, lint and build; local browser execution was blocked because the sandbox disallowed binding its preview port. Do not treat configured browser tests as verified until a successful CI run.
