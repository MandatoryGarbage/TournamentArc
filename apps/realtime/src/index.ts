import { createServer } from "node:http";
import { joinTournamentPayload, tournamentRoom } from "@tournamentarc/shared";
import { Server } from "socket.io";

const port = Number(process.env.REALTIME_PORT ?? 4000);

const httpServer = createServer((req, res) => {
  if (req.url === "/health") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ status: "ok" }));
    return;
  }
  res.writeHead(404).end();
});

const io = new Server(httpServer, {
  cors: { origin: process.env.WEB_ORIGIN ?? "http://localhost:3000" },
});

io.on("connection", (socket) => {
  socket.on("tournament:join", async (payload: unknown) => {
    const parsed = joinTournamentPayload.safeParse(payload);
    if (!parsed.success) {
      socket.emit("error", { message: "Invalid tournament:join payload" });
      return;
    }
    await socket.join(tournamentRoom(parsed.data.tournamentId));
  });
});

// Redis subscription (publishing match updates into rooms) is added in the realtime step.

httpServer.listen(port, () => {
  console.log(`realtime listening on http://localhost:${port}`);
});
