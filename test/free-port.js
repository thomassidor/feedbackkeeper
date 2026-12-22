// A free port for a server a test starts, given by the system. Don't pick one at random: fetch refuses some
// ports ("bad port": 5060, 5061, 6000, 6566 and others, the highest is 10080), and another program may have it.
import net from "node:net";

export async function freePort() {
  for (;;) {
    const server = net.createServer();
    await new Promise((resolve, reject) => { server.on("error", reject); server.listen(0, "127.0.0.1", resolve); });
    const { port } = server.address();
    await new Promise((resolve) => server.close(resolve));
    if (port > 10080) return port;
  }
}
