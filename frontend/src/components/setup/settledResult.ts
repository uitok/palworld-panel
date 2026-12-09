import { getErrorMessage } from '../../api/client';

export const settledValue = <T,>(result: PromiseSettledResult<T>): T | null => (
  result.status === 'fulfilled' ? result.value : null
);

export const settledErrorMessage = (results: PromiseSettledResult<unknown>[]) => {
  const rejected = results.find((result) => result.status === 'rejected');
  return rejected && rejected.status === 'rejected' ? getErrorMessage(rejected.reason) : null;
};
