import { useAuth } from "@clerk/react";

export const publicDemo = import.meta.env.VITE_PUBLIC_DEMO === "true";

const guestSession = {
  isLoaded: true,
  isSignedIn: true,
  getToken: async () => null,
};

function useGuestSession() {
  return guestSession;
}

export const useBoardAuth = publicDemo ? useGuestSession : useAuth;
