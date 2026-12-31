/** Earlier launches already sent their prompt when opening the thread. */
export const statements: readonly string[] = [
  `ALTER TABLE pickup_reservation
   DROP CONSTRAINT pickup_reservation_pkey,
   ADD PRIMARY KEY (task, request_key),
   ADD COLUMN prompt text`,
];
