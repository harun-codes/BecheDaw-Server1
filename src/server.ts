
import app from "./app.js";

const port = Number(process.env.PORT ?? 5000);

app.listen(port, () => {
  console.log(`Bechedaw API is running on port ${port}`);
});
