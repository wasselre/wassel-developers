import { createContext, useContext } from 'react';
import { customerCall, uploadReceipt } from '@/lib/reservations/signing';
/** Production retains exactly the original secret-link endpoints and receipt-storage workflow. */
export const reservationLinkApi = { call: customerCall, upload: uploadReceipt };
export type ReservationLinkApi = typeof reservationLinkApi;
export const ReservationLinkApiContext = createContext<ReservationLinkApi>(reservationLinkApi);
export const useReservationLinkApi = () => useContext(ReservationLinkApiContext);
