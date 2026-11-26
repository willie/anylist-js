const http = require('http');
const { expect } = require('chai');
const AnyList = require('../lib/index');

// Runs against a local HTTP server standing in for www.anylist.com, so it needs
// no credentials and sends AnyList no traffic.
describe('user data cache', function() {
	let server;
	let baseUrl;
	let userDataBody;
	let requests;

	before(async function() {
		const pb = new AnyList({ email: 'x', password: 'x' }).protobuf;
		userDataBody = new pb.PBUserDataResponse({
			shoppingListsResponse: { newLists: [], listResponses: [] },
			recipeDataResponse: { recipes: [], recipeCollections: [] },
			starterListsResponse: {
				recentItemListsResponse: { listResponses: [] },
				favoriteItemListsResponse: { listResponses: [] },
			},
			mealPlanningCalendarResponse: { calendarId: 'calendar' },
		}).toBuffer();

		server = http.createServer((req, res) => {
			requests.push(req.url);
			res.end(req.url === '/data/user-data/get' ? userDataBody : '');
		});
		await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
		baseUrl = `http://127.0.0.1:${server.address().port}`;
	});

	after(function() {
		server.close();
	});

	let anyList;
	beforeEach(function() {
		requests = [];
		anyList = new AnyList({ email: 'x', password: 'x' });
		anyList.clientId = 'test-client';
		anyList.accessToken = 'test-token';
		anyList.client = anyList.client.extend({ prefixUrl: baseUrl });
	});

	const userDataFetches = () => requests.filter(url => url === '/data/user-data/get').length;

	it('fetches on every refresh while no websocket is open', async function() {
		await anyList.getLists();
		await anyList.getLists();
		expect(userDataFetches()).to.equal(2);
	});

	it('reuses the data while the websocket is open and nothing changed', async function() {
		anyList._webSocketOpen = true;
		await anyList.getLists();
		await anyList.getLists();
		await anyList.getRecipes(true);
		await anyList.getMealPlanningCalendarEvents(true);
		expect(userDataFetches()).to.equal(1);
	});

	it('fetches again after a push marks the data stale', async function() {
		anyList._webSocketOpen = true;
		await anyList.getLists();
		anyList._onWebSocketMessage('refresh-user-recipe-data');
		await anyList.getRecipes(true);
		expect(userDataFetches()).to.equal(2);
	});

	it('ignores heartbeats', async function() {
		anyList._webSocketOpen = true;
		await anyList.getLists();
		anyList._onWebSocketMessage('--heartbeat--');
		await anyList.getLists();
		expect(userDataFetches()).to.equal(1);
	});

	it('fetches again after this client writes', async function() {
		anyList._webSocketOpen = true;
		await anyList.getLists();
		await anyList.client.post('data/shopping-lists/update');
		await anyList.getLists();
		expect(userDataFetches()).to.equal(2);
	});
});
