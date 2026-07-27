class Session {
	currentUser = $state<string | null>(null);
}

export const session = new Session();
