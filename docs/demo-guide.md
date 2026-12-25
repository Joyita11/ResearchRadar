# Final demonstration

Allow about five minutes. Start the application using the README instructions.

1. Open the dashboard and select **Open verification lab**. Explain that the EV companies and figures are fictional teaching data.
2. In **Claim checks**, open the evidence for a matching figure and a potential conflict. Explain why different references can share an underlying source.
3. Show **Company comparisons** and **Calculated indicators**. The fictional VoltSpring share rises from 32% in 2025 to 38% in 2026, a change of 6 percentage points.
4. Save a review decision with a note. Download a PDF and show the saved review.
5. Inspect the forecast and its backtest. Compare ridge with the naive baseline and explain the descriptive error band.
6. Open **Model lab** to show the held-out evaluation and confusion matrix.
7. Open the real CPI example to show provenance and explain that the forecast is historical.

## Suggested questions

- Why can a matching figure still be wrong?
- What happens when a source or model fails?
- How would you evaluate the classifier on a new industry?
- When would the naive forecast be preferable?

## Demo recovery

If the dashboard does not load, check that the server is running on port 8000. If the port is occupied, start Uvicorn with `--port 8001` and open that port. The bundled examples require no API keys.
