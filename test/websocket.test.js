const http = require('http');
const { expect } = require('chai');
const WS = require('ws');
const AnyList = require('../lib/index');

// A local server stands in for AnyList's websocket and token endpoint.
describe('websocket', function() {
	const pb = new AnyList({ email: 'x', password: 'x' }).protobuf;
	const userDataBody = new pb.PBUserDataResponse({
		shoppingListsResponse: { newLists: [], listResponses: [] },
		starterListsResponse: {
			recentItemListsResponse: { listResponses: [] },
			favoriteItemListsResponse: { listResponses: [] },
		},
	}).toBuffer();
	let server;
	let wss;
	let baseUrl;
	let connections;
	let onConnection;
	let userDataRequests;

	before(async function() {
		server = http.createServer((req, res) => {
			if (req.url === '/data/user-data/get') {
				userDataRequests++;
				res.end(userDataBody);
				return;
			}

			if (req.url === '/auth/token/refresh') {
				res.end(JSON.stringify({ access_token: 'new-token', refresh_token: 'new-refresh' }));
				return;
			}

			res.statusCode = 404;
			res.end();
		});
		wss = new WS.Server({ server });
		wss.on('connection', (socket, req) => {
			connections.push(req.headers.authorization);
			onConnection(socket);
		});
		await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
		baseUrl = `127.0.0.1:${server.address().port}`;
	});

	after(function() {
		wss.close();
		server.close();
	});

	let anyList;
	beforeEach(function() {
		connections = [];
		userDataRequests = 0;
		anyList = new AnyList({ email: 'x', password: 'x', credentialsFile: null });
		anyList.clientId = 'test-client';
		anyList.accessToken = 'old-token';
		anyList.refreshToken = 'old-refresh';
		anyList.authClient = anyList.authClient.extend({ prefixUrl: `http://${baseUrl}` });
		anyList._webSocketUrl = `ws://${baseUrl}`;
		anyList.client = anyList.client.extend({ prefixUrl: `http://${baseUrl}` });
	});

	afterEach(function() {
		anyList.teardown();
	});

	const waitFor = async condition => {
		const deadline = Date.now() + 3000;
		while (!condition()) {
			if (Date.now() > deadline) {
				throw new Error('timed out');
			}

			// eslint-disable-next-line no-await-in-loop
			await new Promise(resolve => setTimeout(resolve, 10));
		}
	};

	it('refreshes the token and reconnects with it after a 4010 close', async function() {
		onConnection = socket => {
			if (connections.length === 1) {
				socket.close(4010);
			}
		};

		anyList._setupWebSocket();
		await waitFor(() => connections.length === 2);
		expect(connections).to.deep.equal(['Bearer old-token', 'Bearer new-token']);
	});

	it('reconnects when heartbeats stop arriving', async function() {
		anyList._heartbeatInterval = 50;
		onConnection = () => {}; // Never answers.

		anyList._setupWebSocket();
		await waitFor(() => connections.length === 2);
	});

	it('stays connected while heartbeats arrive', async function() {
		anyList._heartbeatInterval = 50;
		onConnection = socket => socket.on('message', data => socket.send(data));

		anyList._setupWebSocket();
		await new Promise(resolve => setTimeout(resolve, 400));
		expect(connections).to.have.length(1);
		expect(anyList._webSocketOpen).to.equal(true);
	});

	it('syncs once for the first reads after login', async function() {
		onConnection = socket => socket.on('message', data => socket.send(data));
		anyList.userDataFile = null;

		await anyList.login();
		await anyList.getLists();
		await new Promise(resolve => setTimeout(resolve, 200));
		await anyList.getLists();
		expect(userDataRequests).to.equal(1);
	});
});
