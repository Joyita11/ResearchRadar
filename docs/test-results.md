# Final validation results

## Automated tests

The local Python regression suite passed **24 tests**. It covers project and run APIs, document extraction, model evaluation, forecasting, claim conflicts, review persistence, report exports and older report upgrades.

Failure-path tests cover missing inputs, a simulated model failure, public-source timeouts and partial source results. JavaScript syntax checks and Python compilation also passed.

## Offline evaluation

The three repetitions in [evaluation.json](evaluation.json) each extracted 5 of 5 unique gold claims. All 15 citation checks resolved, and all 6 extracted passages matched their source text and the fictional reference facts.

The measured workflow times were 447 ms, 106 ms and 107 ms on the test computer. The first run included model loading. Timings vary by machine. Each run recorded zero paid API calls.

The fixture is small and fictional. These results do not establish performance on independent market data. A human usefulness review has not been performed.

## Local deployment

Docker Compose built and started the application on a separate local port. The health endpoint returned version 1.0.0, the verification workflow completed, and the PDF endpoint returned a readable report. The isolated validation container and its test volume were removed afterward.

No external hosting environment was configured. Use the README instructions to start the application locally.
